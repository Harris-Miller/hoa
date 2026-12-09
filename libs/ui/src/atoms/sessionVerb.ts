/** Helpers shared by the Session verbs (`sessionLifecycle.ts`, `sessionTeardown.ts`, `sessionReactivation.ts`). */
import { sessionAttributes } from '@lib/hub/telemetryKeys';
import { Effect, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { isUsablePhase } from '../host/acpSessionBootstrap.ts';
import type { BackendHarnessSnapshot } from '../host/acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { annotateLaunchTargetLogs, annotateSessionLogs } from '../host/sessionTelemetry.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { select } from './virtualSession.atoms.ts';

export type Registry = AtomRegistry.AtomRegistry;

/** Logs a verb's failure with its Session; the verb still fails. */
export const logSessionFailure = (label: string, target: SessionTarget) =>
  Effect.tapError((error: unknown) =>
    Effect.logError(`${label} failed`, Redacted.make(error)).pipe(
      annotateSessionLogs(target.launchTarget, target.sessionId),
    ),
  );

export const sessionSpan = (target: SessionTarget) =>
  Effect.annotateCurrentSpan(sessionAttributes(target.launchTarget, target.sessionId));

export const usableHarness = (registry: Registry, launchTarget: AgentLaunchTarget) => {
  const snapshot = registry.get(backendHarnessSnapshotAtom(launchTarget));
  return isUsablePhase(snapshot.phase) ? snapshot : undefined;
};

/** The usable Backend harness snapshot, or `undefined` after warning that `action` was skipped. */
export const usableHarnessOrSkip = Effect.fnUntraced(function* (
  registry: Registry,
  launchTarget: AgentLaunchTarget,
  action: string,
) {
  const snapshot = usableHarness(registry, launchTarget);
  if (snapshot === undefined) {
    yield* Effect.logWarning(`${action} skipped; backend not usable`).pipe(annotateLaunchTargetLogs(launchTarget));
  }
  return snapshot;
});

export const clearSelectionOf = Effect.fnUntraced(function* (registry: Registry, sessionId: string) {
  const selected = registry.get(selectedAtom);
  if (selected?._tag === 'Session' && selected.sessionId === sessionId) {
    yield* select(registry, undefined);
  }
});

export const updateAndClearSelection = Effect.fnUntraced(function* (
  registry: Registry,
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  update: (snapshot: BackendHarnessSnapshot) => BackendHarnessSnapshot,
) {
  // Re-read: a concurrent Bind or list may have changed the snapshot while the RPC was in flight.
  updateHarnessSnapshot(registry, launchTarget, update);
  yield* clearSelectionOf(registry, sessionId);
});
