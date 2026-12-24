import { Effect, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

/** Helpers shared by Session verbs. */
import { sessionAttributes } from '../telemetryKeys.ts';
import { isUsablePhase } from './acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { committedHarnessSnapshot } from './harnessSnapshot.ts';
import { annotateLaunchTargetLogs, annotateSessionLogs } from './sessionTelemetry.ts';

/** An ACP session on one launch target. */
export type SessionTarget = { readonly launchTarget: AgentLaunchTarget; readonly sessionId: string };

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
  const snapshot = committedHarnessSnapshot(registry, launchTarget);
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
