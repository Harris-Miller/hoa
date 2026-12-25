/** Chat Atom fns: Prompt turn cancel, subagent cancel, permission / elicitation replies, Config change. */
import type { CreateElicitationResponseBody } from '@lib/effect-acp';
import { isRewindPending } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget, SessionRef } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { answerElicitation, answerPermission } from '@lib/orchestration/harness/harnessStateTransitions';
import type { PendingElicitation, PendingPermission } from '@lib/orchestration/harness/pendingInteractions';
import { reportRequestError } from '@lib/orchestration/harness/reportRequestError';
import { setSessionConfigOption } from '@lib/orchestration/harness/sessionConfigChange';
import type { ConfigValueDiff } from '@lib/orchestration/harness/sessionConfiguration';
import { cancelSession, getPromptSpan } from '@lib/orchestration/harness/sessionRpc';
import type { ElicitationSummary } from '@lib/orchestration/harness/sessionUpdateReducer';
import { canCancelSubagent, getSubagent } from '@lib/orchestration/harness/subagent';
import { sessionOrSubagentOf } from '@lib/orchestration/harness/subagentRouting';
import { sessionAttributes } from '@lib/orchestration/telemetryKeys';
import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import {
  agentThoughtToggled,
  elicitationResponded,
  permissionResponded,
  promptCancelled,
  subagentCancelled,
} from '../analytics/catalog.ts';
import { captureEvent, trackEvent } from '../analytics/trackEvent.ts';
import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { hubControlAtom, hubSessionModeAtom, runHubAction } from '../host/hubControl.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { unqueueSessionDraft } from './composer.atoms.ts';
import { cancelPromptTurn } from './promptTurn.ts';
import { selectedActiveSessionAtom } from './selectedActiveSession.atoms.ts';
import { setVirtualConfigOption } from './virtualSession.atoms.ts';

export type ElicitationReply =
  | { response: Extract<CreateElicitationResponseBody, { action: 'accept' }>; summary: ElicitationSummary }
  | { response: Extract<CreateElicitationResponseBody, { action: 'decline' | 'cancel' }> };

/**
 * Prompt turn cancel (see the Prompt turn module), un-queuing the Session's Queued message first: a Queued message must
 * not auto-send once the turn is cancelled, so it goes back into the draft. A pending Edit from here holds the draft,
 * and moves the Queued message back itself.
 */
export const cancelPrompt = (registry: AtomRegistry.AtomRegistry, arg: SessionRef) =>
  Effect.gen(function* () {
    if (registry.get(hubSessionModeAtom)) {
      const result = yield* runHubAction(registry, { op: 'cancel', input: arg });
      return result.cancelled === true;
    }
    const session = registry.get(backendHarnessSnapshotAtom(arg.launchTarget)).sessions[arg.sessionId];
    if (!isRewindPending(session)) {
      unqueueSessionDraft(registry, arg.sessionId);
    }
    return yield* cancelPromptTurn(registry, arg);
  });

export const createChatAtoms = (runtime: HostRuntimeBag) => {
  const { atomRuntime } = runtime;

  /** {@link cancelPrompt}, traced under the turn's prompt span. */
  const cancelPromptAtomFn = atomRuntime
    .fn((arg: { launchTarget: AgentLaunchTarget; sessionId: string }, get: Atom.FnContext) => {
      const parent = getPromptSpan(arg.launchTarget, arg.sessionId);
      return cancelPrompt(get.registry, arg).pipe(
        trackEvent(promptCancelled(arg.launchTarget), Boolean),
        Effect.withSpan('cancelPromptAtomFn', parent !== undefined ? { parent } : { root: true }),
      );
    })
    .pipe(Atom.keepAlive);

  /** Child cancel: only with a current `cancel: {}` grant; never touches root prompt state. */
  const cancelSubagentAtomFn = atomRuntime
    .fn(
      Effect.fnUntraced(
        function* (arg: { launchTarget: AgentLaunchTarget; sessionId: string }, get: Atom.FnContext) {
          yield* Effect.annotateCurrentSpan(sessionAttributes(arg.launchTarget, arg.sessionId));
          const child = getSubagent(get(backendHarnessSnapshotAtom(arg.launchTarget)).subagents, arg.sessionId);
          if (child === undefined) {
            return false;
          }
          if (get(hubSessionModeAtom)) {
            const input =
              child.kind === 'spawned' ? { launchTarget: child.launchTarget, sessionId: child.sessionId } : arg;
            const result = yield* runHubAction(get.registry, { op: 'cancel', input });
            return result.cancelled === true;
          }
          // A Spawned subagent session is a root on its own launch target: its Prompt turn cancel (soft-cancel, Pending
          // interactions resolved) does the work, not a raw `session/cancel`.
          if (child.kind === 'spawned') {
            return yield* cancelPromptTurn(get.registry, {
              launchTarget: child.launchTarget,
              sessionId: child.sessionId,
            });
          }
          if (!canCancelSubagent(child)) {
            return false;
          }
          yield* cancelSession(arg.launchTarget, arg.sessionId);
          return true;
        },
        (self, arg) => self.pipe(trackEvent(subagentCancelled(arg.launchTarget), Boolean)),
        Effect.withSpan('cancelSubagentAtomFn', arg => {
          const parent = getPromptSpan(arg.launchTarget, arg.sessionId);
          return parent !== undefined ? { parent } : { root: true };
        }),
      ),
    )
    .pipe(Atom.keepAlive);

  type RespondElicitationArg = {
    displayed?: Pick<PendingElicitation, 'id' | 'request'>;
    launchTarget: AgentLaunchTarget;
    sessionId: string;
  } & ElicitationReply;

  const respondElicitationAtomFn = atomRuntime
    .fn(
      Effect.fnUntraced(
        function* (arg: RespondElicitationArg, get: Atom.FnContext) {
          yield* Effect.annotateCurrentSpan(sessionAttributes(arg.launchTarget, arg.sessionId));
          const snapshot = get(backendHarnessSnapshotAtom(arg.launchTarget));
          const pending = sessionOrSubagentOf(snapshot, arg.sessionId)?.pendingElicitation;
          const displayed = arg.displayed ?? pending;
          if (displayed === undefined) return;
          if (get(hubSessionModeAtom)) {
            if (arg.displayed === undefined) return;
            const hub = get(hubControlAtom);
            const result = yield* (
              hub?.command({
                op: 'answerElicitation',
                input: {
                  launchTarget: arg.launchTarget,
                  sessionId: arg.sessionId,
                  interactionId: displayed.id,
                  response: arg.response,
                },
              }) ?? Effect.succeed(undefined)
            );
            if (result?.status !== 'ok') return;
          } else {
            if (pending === undefined || pending.id !== displayed.id) return;
            pending.resolve(arg.response);
            // Clear only the elicitation answered: one the agent raised during resolve stays answerable.
            updateHarnessSnapshot(get.registry, arg.launchTarget, current =>
              answerElicitation(current, arg.sessionId, pending, 'summary' in arg ? arg.summary : undefined),
            );
          }
          const { mode } = displayed.request;
          yield* captureEvent(
            elicitationResponded({
              action: arg.response.action,
              mode: mode === 'form' || mode === 'url' ? mode : 'unknown',
            }),
          );
        },
        Effect.withSpan('respondElicitationAtomFn', arg => {
          const parent = getPromptSpan(arg.launchTarget, arg.sessionId);
          return parent !== undefined ? { parent } : { root: true };
        }),
      ),
    )
    .pipe(Atom.keepAlive);

  const respondPermissionAtomFn = atomRuntime
    .fn(
      Effect.fnUntraced(
        function* (
          arg: {
            displayed?: PendingPermission & { readonly id?: string };
            launchTarget: AgentLaunchTarget;
            optionId: string;
            sessionId: string;
          },
          get: Atom.FnContext,
        ) {
          yield* Effect.annotateCurrentSpan(sessionAttributes(arg.launchTarget, arg.sessionId));
          const snapshot = get(backendHarnessSnapshotAtom(arg.launchTarget));
          const pending = sessionOrSubagentOf(snapshot, arg.sessionId)?.pendingPermission;
          const displayed = arg.displayed ?? pending;
          if (displayed === undefined) return;
          if (get(hubSessionModeAtom)) {
            const hub = get(hubControlAtom);
            const id = arg.displayed?.id;
            if (id === undefined || hub === undefined) return;
            const result = yield* hub.command({
              op: 'answerPermission',
              input: {
                interactionId: id,
                launchTarget: arg.launchTarget,
                optionId: arg.optionId,
                sessionId: arg.sessionId,
              },
            });
            if (result?.status !== 'ok') return;
          } else {
            if (pending === undefined || pending !== displayed) return;
            pending.resolve({ outcome: { optionId: arg.optionId, outcome: 'selected' } });
            updateHarnessSnapshot(get.registry, arg.launchTarget, current =>
              answerPermission(current, arg.sessionId, pending),
            );
          }
          yield* captureEvent(
            permissionResponded(
              displayed.request.options.find(option => option.optionId === arg.optionId)?.kind ?? 'unknown',
            ),
          );
        },
        Effect.withSpan('respondPermissionAtomFn', arg => {
          const parent = getPromptSpan(arg.launchTarget, arg.sessionId);
          return parent !== undefined ? { parent } : { root: true };
        }),
      ),
    )
    .pipe(Atom.keepAlive);

  const setConfigOptionAtomFn = atomRuntime
    .fn(
      Effect.fn('setConfigOptionAtomFn', { root: true })(function* (
        arg:
          | { configId: string; launchTarget: AgentLaunchTarget; type: 'boolean'; value: boolean }
          | { configId: string; launchTarget: AgentLaunchTarget; type: 'select'; value: string },
        get: Atom.FnContext,
      ) {
        if (get(selectedAtom)?._tag === 'Virtual') {
          return yield* setVirtualConfigOption(get.registry, arg);
        }

        // Session arm only.
        const active = get(selectedActiveSessionAtom);
        if (active?.launchTarget !== arg.launchTarget) {
          return;
        }
        const { launchTarget, sessionId } = active;
        yield* Effect.annotateCurrentSpan(sessionAttributes(launchTarget, sessionId));
        const change: ConfigValueDiff =
          arg.type === 'boolean'
            ? { configId: arg.configId, type: 'boolean', value: arg.value }
            : { configId: arg.configId, type: 'select', value: arg.value };
        if (get(hubSessionModeAtom)) {
          yield* runHubAction(get.registry, {
            op: 'setConfig',
            input: { launchTarget, sessionId, change },
          });
          return;
        }
        // An Agent that rejects the change: the Config change is reverted and its error is shown in the chat.
        yield* setSessionConfigOption(get.registry, { launchTarget, sessionId }, change).pipe(
          reportRequestError(get.registry, { launchTarget, sessionId }, 'session/set_config_option'),
        );
      }),
    )
    .pipe(Atom.keepAlive);

  /** An Agent thought was expanded or collapsed. The disclosure state itself lives in the view. */
  const toggleAgentThoughtAtomFn = atomRuntime
    .fn((state: 'collapsed' | 'expanded') =>
      Effect.void.pipe(
        trackEvent(agentThoughtToggled(state)),
        Effect.withSpan('toggleAgentThoughtAtomFn', { attributes: { state }, root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  return {
    cancelPromptAtomFn,
    cancelSubagentAtomFn,
    respondElicitationAtomFn,
    respondPermissionAtomFn,
    setConfigOptionAtomFn,
    toggleAgentThoughtAtomFn,
  };
};
