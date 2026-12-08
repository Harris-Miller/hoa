import type { HostServices } from '@lib/context-services';
import { readConfigOptionIndexCache } from '@lib/hoa-home';
import type { StoreChange } from '@lib/hub/protocol';
import { Effect, Option } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { knownLaunchTarget, MOUNTED_AGENT_LAUNCH_TARGETS, toLaunchTarget } from '../host/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { hubStoreConnected, onHubStoreEvent } from '../host/hubStore.ts';
import type { HubStoreEvent } from '../host/hubStore.ts';
/**
 * Startup hydration and the live sync with the Hub store: Projects, Workstreams, and per launch target the Tracked
 * sessions, pins and config option index. The hub is required: nothing is hydrated until it is connected, and every
 * (re)connect resyncs everything, so a change made while the connection was down is never missed.
 */
import { scopeReadsProjects } from '../host/sessionListScope.ts';
import { annotateLaunchTargetLogs } from '../host/sessionTelemetry.ts';
import { configOptionIndexAtom } from './backendState.atoms.ts';
import { dropProjectRows, refreshProjects } from './projects.atoms.ts';
import { syncWindowProject } from './projectsState.atoms.ts';
import { archiveProjectLocally } from './sessionLifecycle.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import {
  hydrateTrackedSessions,
  resetTrackedSessionWrites,
  settleTrackedSessionWrites,
  startTrackedSessionsPersistence,
} from './trackedSessions.ts';
import { applyExternalTrackedSessions } from './trackedSessionsWatch.ts';
import { loadWorkspaceFileStates } from './workspaceFiles.atoms.ts';
import { refreshWorkstreams } from './workstreams.atoms.ts';

/** Syncs run one at a time, in event order, so a notification never overtakes the (re)connect resync that precedes it. */
let syncChain: Promise<void> = Promise.resolve();

/** Test / shutdown helper: resolves once every queued sync has run (including ones queued meanwhile). */
export const settleHarnessSync = async (): Promise<void> => {
  const current = syncChain;
  await current;
  if (current !== syncChain) await settleHarnessSync();
  await settleTrackedSessionWrites();
};

/** Archived Projects this instance has already cleaned up after (deactivated sessions, reset Selected, cleared Handoff sources). */
const cleanedUpArchived = new Set<string>();

/** Runs a read; on failure logs a warning with `message` and carries on. */
const warnOnFailure = <A, E, R>(message: string, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.catchCause(cause => Effect.logWarning(message, cause)));

/**
 * Rereads Projects and applies what changed: the Workspace files of Projects now known, the cleanup of Projects archived
 * (here or in another instance, now or while this one was disconnected), and Session History's eligible rows.
 */
const syncProjects = Effect.fn('syncProjects')(function* (registry: AtomRegistry.AtomRegistry) {
  const projects = yield* refreshProjects(registry);
  syncWindowProject(registry, registry.get(sessionListScopeAtom));
  // Only desktop lists Workspace projects; VS Code never reads their files.
  if (scopeReadsProjects(registry.get(sessionListScopeAtom))) {
    yield* loadWorkspaceFileStates(registry, projects);
  }
  for (const project of projects) {
    if (project.archivedAt === null) {
      cleanedUpArchived.delete(project.id);
    } else if (!cleanedUpArchived.has(project.id)) {
      cleanedUpArchived.add(project.id);
      yield* warnOnFailure('archived project cleanup failed', archiveProjectLocally(registry, project.id));
      dropProjectRows(registry, project.id);
    }
  }
  yield* Effect.forEach(MOUNTED_AGENT_LAUNCH_TARGETS, launchTarget => hydrateTrackedSessions(registry, launchTarget), {
    discard: true,
  });
});

/** Everything, after a (re)connect or at startup: Projects, Workstreams, and each launch target's rows and pins. */
const syncAll = Effect.fn('syncAll')(function* (registry: AtomRegistry.AtomRegistry) {
  yield* warnOnFailure('projects sync failed', syncProjects(registry));
  yield* warnOnFailure('workstreams sync failed', refreshWorkstreams(registry));
  yield* Effect.forEach(
    MOUNTED_AGENT_LAUNCH_TARGETS,
    launchTarget => applyExternalTrackedSessions(registry, launchTarget),
    { concurrency: 'unbounded', discard: true },
  );
});

const syncChange = (registry: AtomRegistry.AtomRegistry, change: StoreChange) => {
  switch (change.kind) {
    case 'projects': {
      return warnOnFailure('projects sync failed', syncProjects(registry));
    }
    case 'workstreams': {
      return warnOnFailure('workstreams sync failed', refreshWorkstreams(registry));
    }
    case 'sessions': {
      const targets = (change.launchTargets ?? [])
        .map(knownLaunchTarget)
        .filter((target): target is AgentLaunchTarget => target !== undefined);
      return Effect.forEach(targets, launchTarget => applyExternalTrackedSessions(registry, launchTarget), {
        concurrency: 'unbounded',
        discard: true,
      });
    }
  }
};

/**
 * Hydrates and syncs the harness caches with the Hub store, and starts tracked sessions persistence for every launch target.
 * Never fails. Returns one unsubscribe that stops every subscription started. Syncs run one at a time, in event order.
 */
export const hydrateHarnessCaches = (
  registry: AtomRegistry.AtomRegistry,
): Effect.Effect<() => void, never, HostServices> =>
  Effect.gen(function* () {
    const run = Effect.runPromiseWith(yield* Effect.context<HostServices>());
    const unsubscribers: (() => void)[] = [];
    let stopped = false;
    const later = (work: Effect.Effect<void, never, HostServices>) => {
      syncChain = syncChain.then(() => (stopped ? undefined : run(work))).catch(() => undefined);
    };

    // The config option index is a file the Harness keeps, not hub state.
    yield* Effect.forEach(
      MOUNTED_AGENT_LAUNCH_TARGETS,
      launchTarget =>
        warnOnFailure(
          `config index hydrate failed for ${launchTarget}`,
          readConfigOptionIndexCache(toLaunchTarget(launchTarget)).pipe(
            Effect.flatMap(config =>
              Option.isSome(config)
                ? Effect.sync(() => {
                    registry.set(configOptionIndexAtom(launchTarget), config.value);
                  })
                : Effect.void,
            ),
          ),
        ).pipe(Effect.annotateLogs({}), annotateLaunchTargetLogs(launchTarget)),
      { concurrency: 'unbounded', discard: true },
    );

    for (const launchTarget of MOUNTED_AGENT_LAUNCH_TARGETS) {
      resetTrackedSessionWrites(launchTarget);
      unsubscribers.push(yield* startTrackedSessionsPersistence(registry, launchTarget));
    }

    const handle = (event: HubStoreEvent) => {
      later(event._tag === 'connected' ? syncAll(registry) : syncChange(registry, event.change));
    };
    unsubscribers.push(onHubStoreEvent(handle));
    if (hubStoreConnected()) {
      later(syncAll(registry));
    }
    return () => {
      stopped = true;
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }
    };
  });
