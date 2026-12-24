/** Chat Atom fns: Prompt turn cancel, subagent cancel, permission / elicitation replies, Config change. */
import type { CreateElicitationResponseBody } from '@lib/effect-acp';
import { isRewindPending } from '@lib/hub/harness/acpSessionBootstrap';
import type { AgentLaunchTarget, SessionRef } from '@lib/hub/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/hub/harness/harnessSnapshot';
import { answerElicitation, answerPermission } from '@lib/hub/harness/harnessStateTransitions';
import { reportRequestError } from '@lib/hub/harness/reportRequestError';
import { setSessionConfigOption } from '@lib/hub/harness/sessionConfigChange';
import type { ConfigValueDiff } from '@lib/hub/harness/sessionConfiguration';
import { cancelSession, getPromptSpan } from '@lib/hub/harness/sessionRpc';
import type { ElicitationSummary } from '@lib/hub/harness/sessionUpdateReducer';
import { canCancelSubagent, getSubagent } from '@lib/hub/harness/subagent';
import { sessionOrSubagentOf } from '@lib/hub/harness/subagentRouting';
import { sessionAttributes } from '@lib/hub/telemetryKeys';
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
  Effect.suspend(() => {
    const session = registry.get(backendHarnessSnapshotAtom(arg.launchTarget)).sessions[arg.sessionId];
    if (!isRewindPending(session)) {
      unqueueSessionDraft(registry, arg.sessionId);
    }
    return cancelPromptTurn(registry, arg);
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
          if (pending === undefined) {
            return;
          }
          pending.resolve(arg.response);
          // Clear only the elicitation answered: one the agent raised during `resolve` stays answerable.
          updateHarnessSnapshot(get.registry, arg.launchTarget, current =>
            answerElicitation(current, arg.sessionId, pending, 'summary' in arg ? arg.summary : undefined),
          );
          const { mode } = pending.request;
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
            launchTarget: AgentLaunchTarget;
            optionId: string;
            sessionId: string;
          },
          get: Atom.FnContext,
        ) {
          yield* Effect.annotateCurrentSpan(sessionAttributes(arg.launchTarget, arg.sessionId));
          const snapshot = get(backendHarnessSnapshotAtom(arg.launchTarget));
          const pending = sessionOrSubagentOf(snapshot, arg.sessionId)?.pendingPermission;
          if (pending === undefined) {
            return;
          }
          pending.resolve({ outcome: { optionId: arg.optionId, outcome: 'selected' } });
          updateHarnessSnapshot(get.registry, arg.launchTarget, current =>
            answerPermission(current, arg.sessionId, pending),
          );
          yield* captureEvent(
            permissionResponded(
              pending.request.options.find(option => option.optionId === arg.optionId)?.kind ?? 'unknown',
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
        const sessionId = get(selectedActiveSessionAtom)?.sessionId;
        if (sessionId === undefined) {
          return;
        }
        yield* Effect.annotateCurrentSpan(sessionAttributes(arg.launchTarget, sessionId));
        const change: ConfigValueDiff =
          arg.type === 'boolean'
            ? { configId: arg.configId, type: 'boolean', value: arg.value }
            : { configId: arg.configId, type: 'select', value: arg.value };
        // An Agent that rejects the change: the Config change is reverted and its error is shown in the chat.
        yield* setSessionConfigOption(get.registry, { launchTarget: arg.launchTarget, sessionId }, change).pipe(
          reportRequestError(get.registry, { launchTarget: arg.launchTarget, sessionId }, 'session/set_config_option'),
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
