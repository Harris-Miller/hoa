/**
 * The agent-facing Spawned subagent verbs behind the Hub's `spawn_subagent`, `wait_subagent` and `cancel_subagent`:
 * each answers with the tool result the agent reads (a Subagent result, ADR 0013), and owns the lifecycle policy —
 * the foreground wait and its bound, promotion to a background Subagent report, and cancel when the caller's turn ends.
 */
import type { HostServices } from '@lib/context-services';
import type { AgentLaunchTarget, SessionRef } from '@lib/orchestration/harness/agentLaunchTarget';
import type { ConfigOptionValues } from '@lib/orchestration/harness/configProbe';
import { describeError } from '@lib/orchestration/harness/requestError';
import { getPromptSpan } from '@lib/orchestration/harness/sessionRpc';
import { MAX_SUBAGENT_WAIT_MS } from '@lib/orchestration/protocol';
import { Deferred, Duration, Effect, Stream } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import { toolFailure, toolSuccess } from '../../host/hubToolHandler.ts';
import type { HubToolResult } from '../../host/hubToolHandler.ts';
import { backendHarnessSnapshotAtom } from '../backendState.atoms.ts';
import { cancelPromptTurn, sessionById } from '../promptTurn.ts';
import { SpawnSubagentError, startSpawnedSubagent } from './lifecycle.ts';
import { childRef, childrenOf } from './links.ts';
import type { SubagentOutcome } from './links.ts';
import { awaitOutcomeEntry, startReporter, subagentRecord, takeOutcomeAsToolResult } from './report.ts';
import type { ChildMeta } from './report.ts';

type Registry = AtomRegistry.AtomRegistry;

export type SpawnSubagentRequest = {
  readonly additionalDirectories?: readonly string[];
  readonly cwd?: string;
  readonly configOptions: ConfigOptionValues;
  /** The mirror's name. */
  readonly description: string;
  readonly launchTarget: AgentLaunchTarget;
  /** Answer at once and report the outcome later, instead of waiting in the foreground. */
  readonly runInBackground: boolean;
  readonly task: string;
};

/** The foreground `spawn_subagent` bound (a `wait_subagent` has none unless its caller passes `timeoutMs`). */
const DEFAULT_BOUND = Duration.millis(MAX_SUBAGENT_WAIT_MS);

/** Whether the caller's turn is over: cancelled, closed, or (for a turn the Harness started) ended. */
const callerGone = (registry: Registry, caller: SessionRef, harnessStartedTurn: boolean) =>
  AtomRegistry.toStream(registry, backendHarnessSnapshotAtom(caller.launchTarget)).pipe(
    Stream.filter(({ sessions }) => {
      const session = sessionById(sessions, caller.sessionId);
      return (
        session?.status !== 'active' ||
        session.promptCancelRequested === true ||
        (harnessStartedTurn && session.pendingClientRequest !== 'prompt')
      );
    }),
    Stream.runHead,
  );

type Waited =
  | { readonly _tag: 'Bound' }
  | { readonly _tag: 'CallerGone' }
  | { readonly _tag: 'Outcome'; readonly outcome: SubagentOutcome };

/**
 * `spawn_subagent`: start a Spawned subagent session for `caller` and, unless `runInBackground`, wait for its outcome up
 * to the bound. Past the bound (or when the agent's call is interrupted) the child is promoted to a background child whose
 * outcome arrives as a Subagent report; when the caller's turn ends first, the child is cancelled.
 */
export const spawnSubagent = Effect.fnUntraced(function* (
  registry: Registry,
  caller: SessionRef,
  request: SpawnSubagentRequest,
): Effect.fn.Return<HubToolResult<'spawn_subagent'>, never, HostServices> {
  const harnessStartedTurn =
    registry.get(backendHarnessSnapshotAtom(caller.launchTarget)).sessions[caller.sessionId]?.pendingClientRequest ===
    'prompt';
  // The child's own prompt span nests under the caller's turn.
  const parentSpan = getPromptSpan(caller.launchTarget, caller.sessionId);
  const start = startSpawnedSubagent(registry, {
    additionalDirectories: request.additionalDirectories,
    cwd: request.cwd,
    configOptions: request.configOptions,
    description: request.description,
    launchTarget: request.launchTarget,
    parent: caller,
    task: request.task,
  });
  const started = yield* (parentSpan === undefined ? start : Effect.withParentSpan(start, parentSpan)).pipe(
    Effect.catchTag('SpawnSubagentError', error => Effect.succeed(error)),
  );
  if (started instanceof SpawnSubagentError) {
    return toolFailure<'spawn_subagent'>({ message: describeError(started), reason: started.reason });
  }
  const spawned: ChildMeta = {
    childLaunchTarget: request.launchTarget,
    childSessionId: started.childSessionId,
    description: request.description,
    task: request.task.trim(),
  };
  const child = childRef(spawned);
  const running = (message: string) =>
    toolSuccess<'spawn_subagent'>({ message, subagent: subagentRecord(registry, spawned, 'running', '') });
  if (request.runInBackground) {
    yield* startReporter(registry, child);
    return running(
      'The subagent runs in the background. Its result arrives later as a <subagent-report> message; or call wait_subagent with this id.',
    );
  }
  // The child runs in a detached fiber, so this wait may be interrupted (hub connection lost) without stopping it; the
  // call then ends, and the link keeps the outcome for `wait_subagent`.
  const waited = yield* Effect.raceAllFirst([
    Effect.map(Deferred.await(started.outcome), (outcome): Waited => ({ _tag: 'Outcome', outcome })),
    Effect.as(callerGone(registry, caller, harnessStartedTurn), { _tag: 'CallerGone' } satisfies Waited),
    Effect.as(Effect.sleep(DEFAULT_BOUND), { _tag: 'Bound' } satisfies Waited),
  ]).pipe(
    // The agent's call is gone (hub connection lost): the child's result still reaches it, as a Subagent report.
    Effect.onInterrupt(() => startReporter(registry, child)),
  );
  switch (waited._tag) {
    case 'Outcome': {
      return takeOutcomeAsToolResult(registry, spawned, waited.outcome);
    }
    case 'CallerGone': {
      yield* cancelPromptTurn(registry, child).pipe(Effect.ignore);
      yield* Deferred.await(started.outcome).pipe(Effect.timeoutOption(DEFAULT_BOUND));
      return toolFailure<'spawn_subagent'>({
        message: 'The subagent was cancelled because your turn ended.',
        reason: 'caller_turn_ended',
      });
    }
    case 'Bound': {
      // Promote to a background child: if the agent never calls `wait_subagent`, the result arrives as a Subagent
      // report (a `wait_subagent` that collects it first suppresses the report).
      yield* startReporter(registry, child);
      return running('The subagent is still running. Call wait_subagent with this id to get its result.');
    }
  }
});

/** `wait_subagent`: each of `caller`'s named children's outcome, or a running Subagent result past `timeoutMs` if given. */
export const waitSubagents = Effect.fnUntraced(function* (
  registry: Registry,
  caller: SessionRef,
  request: { readonly ids: readonly string[]; readonly timeoutMs: number | undefined },
): Effect.fn.Return<HubToolResult<'wait_subagent'>> {
  const links = childrenOf(registry, caller);
  const children = request.ids.map(id => links.find(link => link.childSessionId === id));
  const unknown = request.ids.filter((_id, index) => children[index] === undefined);
  if (unknown.length > 0) {
    return toolFailure<'wait_subagent'>({
      message: `You have no subagent with id ${unknown.map(id => JSON.stringify(id)).join(', ')}.`,
      reason: 'unknown_subagent',
      unknownIds: unknown,
    });
  }
  // No limit unless the agent passes one: a wait without `timeoutMs` lasts until every named child has finished.
  const bound = request.timeoutMs === undefined ? Duration.infinity : Duration.millis(request.timeoutMs);
  const subagents = yield* Effect.forEach(
    children.flatMap(link => (link === undefined ? [] : [link])),
    link => awaitOutcomeEntry(registry, link, bound),
    { concurrency: 'unbounded' },
  );
  return toolSuccess<'wait_subagent'>({ subagents });
});

/** `cancel_subagent`: Prompt turn cancel of one of `caller`'s running children. */
export const cancelSubagent = Effect.fnUntraced(function* (
  registry: Registry,
  caller: SessionRef,
  subagentId: string,
): Effect.fn.Return<HubToolResult<'cancel_subagent'>> {
  const link = childrenOf(registry, caller).find(candidate => candidate.childSessionId === subagentId);
  if (link === undefined) {
    return toolFailure<'cancel_subagent'>({
      message: `You have no subagent with id ${JSON.stringify(subagentId)}.`,
      reason: 'unknown_subagent',
      unknownIds: [subagentId],
    });
  }
  if (Deferred.isDoneUnsafe(link.outcome)) {
    return toolSuccess<'cancel_subagent'>({
      message: 'The subagent has already finished.',
      status: 'already_finished',
    });
  }
  yield* cancelPromptTurn(registry, childRef(link)).pipe(Effect.ignore);
  return toolSuccess<'cancel_subagent'>({
    message: 'Cancel requested; the subagent stops shortly.',
    status: 'cancel_requested',
  });
});
