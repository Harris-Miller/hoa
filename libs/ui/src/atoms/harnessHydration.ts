import type { HostServices } from '@lib/context-services';
import { readConfigOptionIndexCache } from '@lib/hoa-home';
import type { StoreChange } from '@lib/hub/protocol';
import { Effect, Exit, Option, Redacted } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { knownLaunchTarget, MOUNTED_AGENT_LAUNCH_TARGETS, toLaunchTarget } from '../host/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { dropSession } from '../host/harnessStateTransitions.ts';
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
import { dropProjectRows, projectMembershipAtom, refreshProjects } from './projects.atoms.ts';
import { projectsAtom, syncWindowProject } from './projectsState.atoms.ts';
import { syncRecoveryBackupStatus } from './recoveryBackup.atoms.ts';
import { archiveProjectLocally, updateAndClearSelection } from './sessionLifecycle.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import {
  hydrateTrackedSessions,
  settleTrackedSessionWrites,
  startTrackedSessions,
  syncExternalTrackedSessions,
} from './trackedSessions/index.ts';
import { loadWorkspaceFileStates } from './workspaceFiles.atoms.ts';
import { refreshWorkstreams } from './workstreams.atoms.ts';

/** A session Deleted elsewhere leaves Session History and the selection. */
export const dropTrackedRow =
  (registry: AtomRegistry.AtomRegistry) => (launchTarget: AgentLaunchTarget, sessionId: string) =>
    updateAndClearSelection(registry, launchTarget, sessionId, current => dropSession(current, sessionId));

const externalSyncOptions = (registry: AtomRegistry.AtomRegistry) => ({ dropRow: dropTrackedRow(registry) });

/** Syncs run one at a time, in event order, so a notification never overtakes the (re)connect resync that precedes it. */
let syncChain: Promise<void> = Promise.resolve();

/** Test / shutdown helper: resolves once every queued sync has run (including ones queued meanwhile). */
export const settleHarnessSync = async (): Promise<void> => {
  const current = syncChain;
  await current;
  if (current !== syncChain) await settleHarnessSync();
  await settleTrackedSessionWrites();
};

/** Archived Projects this instance has fully cleaned up after (no Active session left, Selected reset, Handoff sources cleared). */
const cleanedUpArchived = new Set<string>();

/** How long a failed or raced cleanup waits before it is tried again, and how many tries in a row before it waits for the next Projects change or reconnect. */
export const ARCHIVE_CLEANUP_RETRY_MS = 5000;
const ARCHIVE_CLEANUP_MAX_RETRIES = 10;

/** Runs a read; on failure logs a warning with `message` and carries on. */
const warnOnFailure = <A, E, R>(message: string, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.catchCause(cause => Effect.logWarning(message, Redacted.make(cause))));

/**
 * The local cleanup of one archived Project. Its rows leave Session History only once nothing of it is Active any more: a
 * session whose Deactivate failed (or that was activated meanwhile) keeps its row, because the row is how the session is
 * known to belong to the Project, so it can be found and Deactivated again. Resolves whether the Project is clean.
 */
const cleanUpArchivedProject = (registry: AtomRegistry.AtomRegistry, projectId: string): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(archiveProjectLocally(registry, projectId));
    if (Exit.isFailure(exit)) {
      yield* Effect.logWarning('archived project cleanup failed', Redacted.make(exit.cause));
      return false;
    }
    if (registry.get(projectMembershipAtom(projectId)).activeSessions.length > 0) return false;
    dropProjectRows(registry, projectId);
    return true;
  });

/**
 * Rereads Projects and applies what changed: the Workspace files of Projects now known, the cleanup of Projects archived
 * (here or in another instance, now or while this one was disconnected), and Session History's eligible rows. A Project is
 * remembered as cleaned only after its cleanup succeeded; one that failed, or that got an Active session again (an
 * activation that finished after the archive), is cleaned again by the next sync. Resolves whether every archived Project is clean.
 */
const syncProjects = Effect.fn('syncProjects')(function* (registry: AtomRegistry.AtomRegistry) {
  const projects = yield* refreshProjects(registry);
  syncWindowProject(registry, registry.get(sessionListScopeAtom));
  // Only desktop lists Workspace projects; VS Code never reads their files.
  if (scopeReadsProjects(registry.get(sessionListScopeAtom))) {
    yield* loadWorkspaceFileStates(registry, projects);
  }
  let clean = true;
  for (const project of projects) {
    if (project.archivedAt === null) {
      cleanedUpArchived.delete(project.id);
    } else if (
      !cleanedUpArchived.has(project.id) ||
      registry.get(projectMembershipAtom(project.id)).activeSessions.length > 0
    ) {
      cleanedUpArchived.delete(project.id);
      if (yield* cleanUpArchivedProject(registry, project.id)) {
        cleanedUpArchived.add(project.id);
      } else {
        clean = false;
      }
    }
  }
  yield* Effect.forEach(MOUNTED_AGENT_LAUNCH_TARGETS, launchTarget => hydrateTrackedSessions(registry, launchTarget), {
    discard: true,
  });
  return clean;
});

/** Archived Projects that have an Active session, as one comparable value: it changes when an activation lands in one. */
const archivedWithActiveSessionsAtom = Atom.make(get =>
  get(projectsAtom)
    .filter(project => project.archivedAt !== null && get(projectMembershipAtom(project.id)).activeSessions.length > 0)
    .map(project => project.id)
    .join(','),
);

/** A Projects sync that reports whether the archived Projects are clean (a failed sync counts as not clean: it is tried again). */
const syncProjectsReporting = (registry: AtomRegistry.AtomRegistry, projectsSynced: (clean: boolean) => void) =>
  syncProjects(registry).pipe(
    Effect.catchCause(cause =>
      Effect.logWarning('projects sync failed', Redacted.make(cause)).pipe(Effect.map(() => false)),
    ),
    Effect.tap(clean =>
      Effect.sync(() => {
        projectsSynced(clean);
      }),
    ),
    Effect.asVoid,
  );

/** Everything, after a (re)connect or at startup: Projects, Workstreams, and each launch target's rows and pins. */
const syncAll = Effect.fn('syncAll')(function* (
  registry: AtomRegistry.AtomRegistry,
  projectsSynced: (clean: boolean) => void,
) {
  yield* syncProjectsReporting(registry, projectsSynced);
  yield* warnOnFailure('workstreams sync failed', refreshWorkstreams(registry));
  yield* syncRecoveryBackupStatus(registry);
  yield* Effect.forEach(
    MOUNTED_AGENT_LAUNCH_TARGETS,
    launchTarget => syncExternalTrackedSessions(registry, launchTarget, externalSyncOptions(registry)),
    { concurrency: 'unbounded', discard: true },
  );
});

const syncChange = (
  registry: AtomRegistry.AtomRegistry,
  change: StoreChange,
  projectsSynced: (clean: boolean) => void,
) => {
  switch (change.kind) {
    case 'projects': {
      return syncProjectsReporting(registry, projectsSynced);
    }
    case 'workstreams': {
      return warnOnFailure('workstreams sync failed', refreshWorkstreams(registry));
    }
    case 'backup': {
      return syncRecoveryBackupStatus(registry);
    }
    case 'sessions': {
      const targets = (change.launchTargets ?? [])
        .map(knownLaunchTarget)
        .filter((target): target is AgentLaunchTarget => target !== undefined);
      return Effect.forEach(
        targets,
        launchTarget => syncExternalTrackedSessions(registry, launchTarget, externalSyncOptions(registry)),
        {
          concurrency: 'unbounded',
          discard: true,
        },
      );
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
    // An archived Project whose cleanup failed or raced is tried again after a pause (and by every Projects change, reconnect
    // and activation landing in an archived Project), a bounded number of times in a row.
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;
    const projectsSynced = (clean: boolean) => {
      if (clean) {
        retries = 0;
        return;
      }
      if (retryTimer !== undefined || stopped || retries >= ARCHIVE_CLEANUP_MAX_RETRIES) return;
      retries += 1;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        later(syncProjectsReporting(registry, projectsSynced));
      }, ARCHIVE_CLEANUP_RETRY_MS);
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
        ).pipe(annotateLaunchTargetLogs(launchTarget)),
      { concurrency: 'unbounded', discard: true },
    );

    for (const launchTarget of MOUNTED_AGENT_LAUNCH_TARGETS) {
      unsubscribers.push(yield* startTrackedSessions(registry, launchTarget));
    }

    const handle = (event: HubStoreEvent) => {
      retries = 0;
      later(
        event._tag === 'connected'
          ? syncAll(registry, projectsSynced)
          : syncChange(registry, event.change, projectsSynced),
      );
    };
    unsubscribers.push(onHubStoreEvent(handle));
    // A session activated in an archived Project after its cleanup (an activation that was still running) is Deactivated again.
    unsubscribers.push(
      registry.subscribe(archivedWithActiveSessionsAtom, ids => {
        if (ids !== '') later(syncProjectsReporting(registry, projectsSynced));
      }),
    );
    if (hubStoreConnected()) {
      later(syncAll(registry, projectsSynced));
    }
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }
    };
  });
