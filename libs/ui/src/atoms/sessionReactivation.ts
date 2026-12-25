import { isSessionActiveOrActivating } from '@lib/orchestration/harness/acpSessionBootstrap';
import { MOUNTED_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { ConfigOptionIndex } from '@lib/orchestration/harness/configProbe';
import { committedHarnessSnapshot, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { failActivation } from '@lib/orchestration/harness/harnessStateTransitions';
import { probeConfigOptionIndex, publishRescannedIndex } from '@lib/orchestration/harness/sessionRpc';
import { annotateLaunchTargetLogs } from '@lib/orchestration/harness/sessionTelemetry';
import { Duration, Effect, Schema, Semaphore } from 'effect';

import { awaitHubSettled } from '../host/hubConnection.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { sessionsToReactivate } from '../host/sessionsToReactivate.ts';
import {
  backendDesiredStateAtom,
  backendHarnessSnapshotAtom,
  configOptionIndexAtom,
  selectedAtom,
} from './backendState.atoms.ts';
import type { BackendRestartFailed } from './harness.atoms.ts';
import { activateSession, deactivateSession } from './sessionLifecycle.ts';
import { logSessionFailure } from './sessionVerb.ts';
import type { Registry } from './sessionVerb.ts';
import { endSpawnedChildren, isChildIn, subagentLinksAtom } from './spawnedSubagent/index.ts';
import {
  awaitVirtualSettled,
  rebindVirtual,
  restoreVirtualAfterProviderRestart,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';
/** Stop then start a Provider and wait until usable again; see `restartBackendAwaitingUsable`. */
export type RestartBackend = (
  launchTarget: AgentLaunchTarget,
  registry: Registry,
) => Effect.Effect<void, BackendRestartFailed>;

/** Options of one launch target's reactivation. */
type GroupOptions = {
  /** Runs right after the restart succeeded, before the sessions are Activated; its failure counts as a restart failure. */
  readonly afterRestart?: Effect.Effect<void, { readonly message: string }>;
};

type ReactivateOptions = GroupOptions & {
  /** Only this launch target, restarted even with no active sessions (Rescan models: the live Provider is stale). */
  readonly only?: AgentLaunchTarget;
};

/** How a launch target's group ended. */
type GroupOutcome = 'Restarted' | { readonly restartFailed: string };

/** Show a failure on each Session's chat (the "Activation failed" banner with Retry). */
const failSessions = (
  registry: Registry,
  launchTarget: AgentLaunchTarget,
  sessionIds: readonly string[],
  message: string,
) => {
  updateHarnessSnapshot(registry, launchTarget, current =>
    sessionIds.reduce((next, sessionId) => failActivation(next, sessionId, [{ message }], undefined), current),
  );
};

/** Activate one Session after its Provider restarted. A failure is shown on the Session and logged; never fails. */
const reactivateSession = (registry: Registry, target: SessionTarget, label: string) =>
  activateSession(registry, { ...target, keepSelection: true }).pipe(
    Effect.catchTag('AgentCapabilityMissing', error =>
      Effect.sync(() => {
        failSessions(
          registry,
          target.launchTarget,
          [target.sessionId],
          `${error.message} Start a new session to continue.`,
        );
      }),
    ),
    logSessionFailure(label, target),
    Effect.ignore,
  );

const activateGroup = (registry: Registry, group: readonly SessionTarget[]) =>
  Effect.forEach(group, target => reactivateSession(registry, target, 'reactivateActiveSessions activate'), {
    concurrency: 1,
  });

/** The Virtual session when it is Bound to this launch target; a restart drops its target and Config. */
const boundVirtualOf = (registry: Registry, launchTarget: AgentLaunchTarget) => {
  const virtual = registry.get(virtualSessionAtom);
  return virtual?.launchTarget === launchTarget ? virtual : undefined;
};

/** Deactivate every session of one launch target, restart its Provider, then Activate them again. */
const reactivateTargetGroup = Effect.fnUntraced(function* (
  registry: Registry,
  restartBackend: RestartBackend,
  launchTarget: AgentLaunchTarget,
  group: readonly SessionTarget[],
  options: GroupOptions,
) {
  yield* Effect.forEach(group, target => deactivateSession(registry, target).pipe(Effect.ignore), { concurrency: 1 });
  // The restart drops a Bound Virtual draft's target and Config; capture them to restore it after.
  const virtualBefore = boundVirtualOf(registry, launchTarget);
  // Restart rather than only close and resume: a Provider (Codex) may ignore changed MCP servers on a resume after a close.
  const restartError = yield* restartBackend(launchTarget, registry).pipe(
    Effect.andThen(options.afterRestart ?? Effect.void),
    Effect.as(undefined),
    Effect.catch(error => Effect.succeed(error)),
  );
  if (restartError !== undefined) {
    yield* Effect.logError('reactivateActiveSessions restart failed', restartError).pipe(
      annotateLaunchTargetLogs(launchTarget),
    );
    // The sessions stay inactive: say so in each one's chat (the "Activation failed" banner with Retry).
    const reason = 'reason' in restartError ? restartError.reason : restartError.message;
    failSessions(
      registry,
      launchTarget,
      group.map(target => target.sessionId),
      `Provider restart failed: ${reason}`,
    );
    return { restartFailed: reason };
  }
  yield* activateGroup(registry, group);
  if (virtualBefore !== undefined) {
    yield* restoreVirtualAfterProviderRestart(registry, virtualBefore);
  }
  return 'Restarted' as const;
});

/** Generous: a cold hub start (Node spawn) can outlast a session RPC's own settle window. */
const HUB_SETTLE_TIMEOUT = Duration.minutes(1);
/** One reactivation at a time per registry, so a second change never starts while the first holds a session between steps. */
const reactivateLocks = new WeakMap<Registry, Semaphore.Semaphore>();
const reactivateLockOf = (registry: Registry) => {
  const existing = reactivateLocks.get(registry);
  if (existing !== undefined) return existing;
  const lock = Semaphore.makeUnsafe(1);
  reactivateLocks.set(registry, lock);
  return lock;
};

/**
 * Reactivate every active session (all launch targets) so its `session/load` / `session/resume` re-reads the current
 * hub state (used by Rescan models): Deactivate (cancels a running Prompt turn, ends Spawned subagent
 * children, closes on the agent, revokes the credential), then restart the Provider (Codex ignores changed MCP
 * servers on a resume after a close) and Activate again. Waits for the hub to leave `connecting` first. Spawned
 * subagent sessions are skipped (they end with their parent); the Bound Virtual session is rebound instead. One
 * session's failure is logged and never blocks the others; a Provider that fails to restart keeps its sessions inactive
 * and never blocks other Providers; Selected is kept. Only Providers with sessions to reactivate restart, never a
 * stopped one. Each launch target's Deactivate + restart + Activate group is uninterruptible and serialized, so a second
 * change mid-run never leaves a session Deactivated.
 */
export const reactivateActiveSessions = Effect.fn('reactivateActiveSessions')(function* (
  registry: Registry,
  restartBackend: RestartBackend,
  options: ReactivateOptions = {},
) {
  const { only } = options;
  yield* awaitHubSettled(HUB_SETTLE_TIMEOUT);
  // An in-flight Bind / Materialize decides whether the Virtual session counts as Bound below.
  yield* awaitVirtualSettled(registry);
  return yield* reactivateLockOf(registry).withPermits(1)(
    Effect.gen(function* () {
      const virtual = registry.get(virtualSessionAtom);
      const links = registry.get(subagentLinksAtom);
      // A Provider the user stopped is never started by this; its sessions are already inactive.
      const targets = sessionsToReactivate(
        MOUNTED_AGENT_LAUNCH_TARGETS.filter(launchTarget => only === undefined || launchTarget === only).map(
          launchTarget => ({
            launchTarget,
            snapshot: registry.get(backendHarnessSnapshotAtom(launchTarget)),
          }),
        ),
        target =>
          registry.get(backendDesiredStateAtom(target.launchTarget)) === 'stopped' ||
          isChildIn(links, target) ||
          (virtual?.launchTarget === target.launchTarget && virtual.sessionId === target.sessionId),
      );
      const selectedBefore = registry.get(selectedAtom);
      // A Spawned subagent child on another target would otherwise die with that target's restart before its
      // parent's group ends its links.
      yield* Effect.forEach(targets, target => endSpawnedChildren(registry, target), { concurrency: 1 });
      const groups = Map.groupBy(targets, target => target.launchTarget);
      if (only !== undefined && !groups.has(only) && registry.get(backendDesiredStateAtom(only)) !== 'stopped') {
        groups.set(only, []);
      }
      const outcomes = new Map<AgentLaunchTarget, GroupOutcome>();
      yield* Effect.forEach(
        [...groups],
        ([launchTarget, group]) =>
          reactivateTargetGroup(registry, restartBackend, launchTarget, group, options).pipe(
            Effect.uninterruptible,
            Effect.tap(outcome => Effect.sync(() => outcomes.set(launchTarget, outcome))),
          ),
        { concurrency: 1 },
      );
      // Deactivate clears Selected when it was the reactivated session; put it back unless the user moved meanwhile.
      if (selectedBefore?._tag === 'Session' && registry.get(selectedAtom) === undefined) {
        registry.set(selectedAtom, selectedBefore);
      }
      yield* rebindVirtual(registry);
      return outcomes;
    }),
  );
});

/** What a launch target held right before its Provider stopped: its active Sessions and its Bound draft. */
export type StateBeforeRestart = {
  readonly activeSessionIds: ReadonlySet<string>;
  readonly virtual: Parameters<typeof restoreVirtualAfterProviderRestart>[1] | undefined;
};

/** Capture, right before the Provider stops (not earlier: the user may select something else first). */
export const captureStateBeforeRestart = (registry: Registry, launchTarget: AgentLaunchTarget): StateBeforeRestart => {
  const { sessions } = registry.get(backendHarnessSnapshotAtom(launchTarget));
  return {
    activeSessionIds: new Set(
      Object.entries(sessions)
        .filter(([, session]) => isSessionActiveOrActivating(session.status))
        .map(([id]) => id),
    ),
    virtual: boundVirtualOf(registry, launchTarget),
  };
};

/**
 * After a Provider restart (runtime install): wait until it is usable, then restore the draft and reopen the Session
 * that is Selected now, if it was active before the stop (so a selection made during the install is honored; a
 * selection of something else, or of a session that was already inactive, is left alone). Reopening uses the normal
 * Activate path (`session/resume` / `session/load`). A restart that never became usable leaves the Selected Session
 * inactive with the failure on it. Never fails; other sessions stay inactive until selected.
 */
export const reopenSelectionAfterRestart = Effect.fn('reopenSelectionAfterRestart')(function* (
  registry: Registry,
  launchTarget: AgentLaunchTarget,
  saved: StateBeforeRestart,
  awaitUsable: Effect.Effect<void, BackendRestartFailed>,
) {
  const selectedSessionId = () => {
    const selected = registry.get(selectedAtom);
    return selected?._tag === 'Session' && saved.activeSessionIds.has(selected.sessionId)
      ? selected.sessionId
      : undefined;
  };
  if (saved.activeSessionIds.size === 0 && saved.virtual === undefined) {
    return;
  }
  const failure = yield* awaitUsable.pipe(
    Effect.as(undefined),
    Effect.catch(error => Effect.succeed(error)),
  );
  if (failure !== undefined) {
    yield* Effect.logError('reopenSelectionAfterRestart restart failed', failure).pipe(
      annotateLaunchTargetLogs(launchTarget),
    );
    const sessionId = selectedSessionId();
    if (sessionId !== undefined) {
      failSessions(registry, launchTarget, [sessionId], `Provider restart failed: ${failure.reason}`);
    }
    return;
  }
  // Serialized with Rescan models (it restarts and reactivates under the same lock), so the two never race.
  yield* reactivateLockOf(registry).withPermits(1)(
    Effect.gen(function* () {
      if (saved.virtual !== undefined) {
        yield* restoreVirtualAfterProviderRestart(registry, saved.virtual);
      }
      const sessionId = selectedSessionId();
      if (sessionId !== undefined) {
        yield* reactivateSession(registry, { launchTarget, sessionId }, 'reopenSelectionAfterRestart activate');
      }
    }),
  );
});

/**
 * Wrap the stop (and restart) of a Provider: capture right before it runs, and once it ends (success or failure)
 * reopen the Selected Session when `enabled()` says the Provider is meant to run again. The reopen is detached: it waits
 * for the new Provider to become usable (up to minutes), which must neither hold the caller's job open nor block its
 * interruption by a repeat call.
 */
export const withSelectionReopened =
  (
    registry: Registry,
    launchTarget: AgentLaunchTarget,
    awaitUsable: Effect.Effect<void, BackendRestartFailed>,
    enabled: () => boolean,
  ) =>
  <A, E, R>(stop: Effect.Effect<A, E, R>) =>
    // Under the reactivation lock: a Rescan that holds it is mid Deactivate / restart / Activate, so capturing (or stopping)
    // meanwhile would see its sessions inactive, or stop the Provider it is restarting. The detached reopen only queues
    // for the lock once this releases, and `restartBackend` never goes through here, so there is no re-entrancy.
    reactivateLockOf(registry).withPermits(1)(
      Effect.suspend(() => {
        const saved = captureStateBeforeRestart(registry, launchTarget);
        return stop.pipe(
          Effect.onExit(() =>
            enabled()
              ? Effect.forkDetach(reopenSelectionAfterRestart(registry, launchTarget, saved, awaitUsable)).pipe(
                  Effect.asVoid,
                )
              : Effect.void,
          ),
        );
      }),
    );

/** What a Rescan models run did. */
export type RescanModelsOutcome = 'AlreadyRunning' | 'Rescanned';

/** The Rescan found changes but could not apply them: the Provider did not come back, so its sessions are inactive and the previous models were kept. */
export class RescanRestartFailed extends Schema.TaggedError<RescanRestartFailed>()('RescanRestartFailed', {
  launchTarget: Schema.String,
  reason: Schema.String,
}) {}

/** One Rescan per registry and launch target at a time (the restart replaces the Backend connection, so the flag lives here). */
const rescansInFlight = new WeakMap<Registry, Set<AgentLaunchTarget>>();

/**
 * Rescan models for a launch target: probe a fresh Provider process, then, when the catalog changed, restart the live
 * Provider (it predates the scan: it would refuse the new models and its next `session/new` would put the stale list
 * back) and reactivate its sessions (`reactivateActiveSessions`). The fresh index is published only after the restart,
 * on the new connection and before the sessions Activate, so no RPC of the old process can overwrite it. A failed probe
 * touches nothing; a failed restart fails `RescanRestartFailed` and keeps the previous index. The restart cancels any
 * in-flight Prompt turn and ends Spawned children (also ones started while the probe runs), so callers must get the
 * user's explicit consent before calling this; there is deliberately no turn check here to race against.
 */
export const rescanModels = Effect.fn('rescanModels')(function* <E, R>(
  registry: Registry,
  restartBackend: RestartBackend,
  launchTarget: AgentLaunchTarget,
  probe: Effect.Effect<ConfigOptionIndex, E, R>,
) {
  const inFlight = rescansInFlight.get(registry) ?? new Set<AgentLaunchTarget>();
  rescansInFlight.set(registry, inFlight);
  if (inFlight.has(launchTarget)) {
    return 'AlreadyRunning' as const;
  }
  inFlight.add(launchTarget);
  return yield* Effect.gen(function* () {
    const index = yield* probeConfigOptionIndex(launchTarget, probe);
    if (JSON.stringify(registry.get(configOptionIndexAtom(launchTarget))) === JSON.stringify(index)) {
      return 'Rescanned' as const;
    }
    // A session with no transcript has nothing for `session/load` to read (Codex: "no rollout found"), so the restart would
    // strand it inactive and unopenable. Refuse before touching anything; the user sends a first prompt or closes it.
    const empty = Object.values(committedHarnessSnapshot(registry, launchTarget).sessions).some(
      session => isSessionActiveOrActivating(session.status) && session.transcript.items.length === 0,
    );
    if (empty) {
      return yield* new RescanRestartFailed({
        launchTarget,
        reason:
          'a session has no messages yet and could not be reopened; send a message in it or snooze it, then rescan',
      });
    }
    const publish = publishRescannedIndex(launchTarget, index).pipe(
      Effect.mapError(error => ({ message: `${error._tag}: ${launchTarget} is not connected` })),
    );
    const outcome = (yield* reactivateActiveSessions(registry, restartBackend, {
      afterRestart: publish,
      only: launchTarget,
    })).get(launchTarget);
    if (outcome === 'Restarted') {
      return 'Rescanned' as const;
    }
    return yield* new RescanRestartFailed({
      launchTarget,
      reason: outcome === undefined ? 'the provider is stopped' : outcome.restartFailed,
    });
  }).pipe(Effect.ensuring(Effect.sync(() => inFlight.delete(launchTarget))));
});
