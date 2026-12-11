import type { HostServices } from '@lib/context-services';
import { mergeCommandCatalog, readCommandCatalogCache, readConfigOptionIndexCache } from '@lib/hoa-home';
import type { StoreChange } from '@lib/hub/protocol';
import { Effect, Option, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { knownLaunchTarget, MOUNTED_AGENT_LAUNCH_TARGETS, toLaunchTarget } from '../host/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { worktreeFolds } from '../host/gitWorktree.ts';
import { dropSession } from '../host/harnessStateTransitions.ts';
import { hubStoreConnected, onHubStoreEvent } from '../host/hubStore.ts';
import type { HubStoreEvent } from '../host/hubStore.ts';
import type { Project } from '../host/projectResolution.ts';
/**
 * Startup hydration and the live sync with the Hub store: Projects, Workstreams, and per launch target the Tracked
 * sessions, pins and config option index. The hub is required: nothing is hydrated until it is connected, and every
 * (re)connect resyncs everything, so a change made while the connection was down is never missed.
 */
import { scopeReadsProjects } from '../host/sessionListScope.ts';
import { annotateLaunchTargetLogs } from '../host/sessionTelemetry.ts';
import { makeArchivedProjectCleanup } from './archivedProjectCleanup.ts';
import { commandCatalogAtom, configOptionIndexAtom } from './backendState.atoms.ts';
import { refreshProjects } from './projects.atoms.ts';
import { syncWindowProject, worktreeFoldsAtom, worktreeFoldsLookupAtom } from './projectsState.atoms.ts';
import { syncRecoveryBackupStatus } from './recoveryBackup.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { updateAndClearSelection } from './sessionVerb.ts';
import {
  hydrateTrackedSessions,
  settleTrackedSessionWrites,
  startTrackedSessions,
  syncExternalTrackedSessions,
} from './trackedSessions/index.ts';
import { loadWorkspaceFileStates } from './workspaceFiles.atoms.ts';
import { foldWindowProject } from './workspaceProject.ts';
import { refreshWorkstreams } from './workstreams.atoms.ts';

/** A session Deleted elsewhere leaves Session History and the selection. */
export const dropTrackedRow =
  (registry: AtomRegistry.AtomRegistry) => (launchTarget: AgentLaunchTarget, sessionId: string) =>
    updateAndClearSelection(registry, launchTarget, sessionId, current => dropSession(current, sessionId));

const externalSyncOptions = (registry: AtomRegistry.AtomRegistry) => ({ dropRow: dropTrackedRow(registry) });

/** The newest fold lookup, so tests can settle it; the registry's `worktreeFoldsLookupAtom` is what actions wait on. */
let foldLookups: Promise<void> = Promise.resolve();
let foldGeneration = 0;

/** Syncs run one at a time, in event order, so a notification never overtakes the (re)connect resync that precedes it. */
let syncChain: Promise<void> = Promise.resolve();

/** Test / shutdown helper: resolves once every queued sync has run (including ones queued meanwhile). */
export const settleHarnessSync = async (): Promise<void> => {
  const current = syncChain;
  await current;
  await foldLookups;
  if (current !== syncChain) await settleHarnessSync();
  await settleTrackedSessionWrites();
};

type ArchivedProjectCleanup = ReturnType<typeof makeArchivedProjectCleanup>;

/** Runs a read; on failure logs a warning with `message` and carries on. */
const warnOnFailure = <A, E, R>(message: string, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.catchCause(cause => Effect.logWarning(message, Redacted.make(cause))));

/**
 * Desktop: starts recomputing which existing Projects are linked worktrees of another Project's repo (display only; git
 * failures mean no folds). It runs detached, so slow git never holds up the serialized sync chain (Workstreams, hub
 * events); the newest lookup wins and an older one's result is dropped. Actions on a group wait on
 * `worktreeFoldsLookupAtom` so they see current membership.
 */
const syncWorktreeFolds = (registry: AtomRegistry.AtomRegistry, projects: readonly Project[]) =>
  scopeReadsProjects(registry.get(sessionListScopeAtom))
    ? Effect.gen(function* () {
        const run = Effect.runPromiseWith(yield* Effect.context<HostServices>());
        foldGeneration += 1;
        const generation = foldGeneration;
        const lookup = run(
          worktreeFolds(projects).pipe(
            Effect.tap(folds =>
              Effect.sync(() => {
                if (generation === foldGeneration) registry.set(worktreeFoldsAtom, folds);
              }),
            ),
            Effect.asVoid,
          ),
        ).catch(() => {
          // A lookup that died answers like git unable to: no folds, never the previous (possibly stale) ones.
          if (generation === foldGeneration) registry.set(worktreeFoldsAtom, new Map());
        });
        registry.set(worktreeFoldsLookupAtom, lookup);
        foldLookups = lookup;
      })
    : Effect.void;

/**
 * Rereads Projects and applies what changed: the Workspace files of Projects now known, the cleanup of Projects archived
 * (here or in another instance, now or while this one was disconnected), and Session History's eligible rows. A Project is
 * remembered as cleaned only after its cleanup succeeded; one that failed, or that got an Active session again (an
 * activation that finished after the archive), is cleaned again by the next sync. Resolves whether every archived Project is clean.
 */
const syncProjects = Effect.fn('syncProjects')(function* (
  registry: AtomRegistry.AtomRegistry,
  cleanup: ArchivedProjectCleanup,
) {
  const projects = yield* refreshProjects(registry);
  syncWindowProject(registry, registry.get(sessionListScopeAtom));
  // VS Code on a linked git worktree: the window lists the repo's existing Project, not a new one.
  yield* foldWindowProject(registry);
  // Only desktop lists Workspace projects; VS Code never reads their files.
  if (scopeReadsProjects(registry.get(sessionListScopeAtom))) {
    yield* loadWorkspaceFileStates(registry, projects);
  }
  const clean = yield* cleanup.run(projects);
  yield* Effect.forEach(MOUNTED_AGENT_LAUNCH_TARGETS, launchTarget => hydrateTrackedSessions(registry, launchTarget), {
    discard: true,
  });
  // Last, so a slow or missing git never delays the rows: the sidebar shows the Projects, then folds the worktree ones.
  yield* syncWorktreeFolds(registry, projects);
  return clean;
});

/** A Projects sync that reports whether the archived Projects are clean (a failed sync counts as not clean: it is tried again). */
const syncProjectsReporting = (registry: AtomRegistry.AtomRegistry, cleanup: ArchivedProjectCleanup) =>
  syncProjects(registry, cleanup).pipe(
    Effect.catchCause(cause =>
      Effect.logWarning('projects sync failed', Redacted.make(cause)).pipe(Effect.map(() => false)),
    ),
    Effect.tap(clean =>
      Effect.sync(() => {
        cleanup.report(clean);
      }),
    ),
    Effect.asVoid,
  );

/** Everything, after a (re)connect or at startup: Projects, Workstreams, and each launch target's rows and pins. */
const syncAll = Effect.fn('syncAll')(function* (registry: AtomRegistry.AtomRegistry, cleanup: ArchivedProjectCleanup) {
  yield* syncProjectsReporting(registry, cleanup);
  yield* warnOnFailure('workstreams sync failed', refreshWorkstreams(registry));
  yield* syncRecoveryBackupStatus(registry);
  yield* Effect.forEach(
    MOUNTED_AGENT_LAUNCH_TARGETS,
    launchTarget => syncExternalTrackedSessions(registry, launchTarget, externalSyncOptions(registry)),
    { concurrency: 'unbounded', discard: true },
  );
});

const syncChange = (registry: AtomRegistry.AtomRegistry, change: StoreChange, cleanup: ArchivedProjectCleanup) => {
  switch (change.kind) {
    case 'projects': {
      return syncProjectsReporting(registry, cleanup);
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

/** Merge the cached command catalog into the in-memory one (live entries win). Never writes the cache. */
export const hydrateCommandCatalog = (registry: AtomRegistry.AtomRegistry, launchTarget: AgentLaunchTarget) =>
  readCommandCatalogCache(toLaunchTarget(launchTarget)).pipe(
    Effect.flatMap(cached =>
      Option.isSome(cached)
        ? Effect.sync(() => {
            registry.set(
              commandCatalogAtom(launchTarget),
              mergeCommandCatalog(cached.value, registry.get(commandCatalogAtom(launchTarget)).commands),
            );
          })
        : Effect.void,
    ),
  );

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
    const cleanup: ArchivedProjectCleanup = makeArchivedProjectCleanup(registry, () => {
      later(syncProjectsReporting(registry, cleanup));
    });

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

    // Same for the command catalog; a missing or invalid file leaves the catalog as is. Merged, not replaced: a
    // session may already have advertised commands. No write here, so nothing is lost.
    yield* Effect.forEach(
      MOUNTED_AGENT_LAUNCH_TARGETS,
      launchTarget =>
        warnOnFailure(
          `command catalog hydrate failed for ${launchTarget}`,
          hydrateCommandCatalog(registry, launchTarget),
        ).pipe(annotateLaunchTargetLogs(launchTarget)),
      { concurrency: 'unbounded', discard: true },
    );

    for (const launchTarget of MOUNTED_AGENT_LAUNCH_TARGETS) {
      unsubscribers.push(yield* startTrackedSessions(registry, launchTarget));
    }

    const handle = (event: HubStoreEvent) => {
      cleanup.resetRetries();
      later(event._tag === 'connected' ? syncAll(registry, cleanup) : syncChange(registry, event.change, cleanup));
    };
    unsubscribers.push(onHubStoreEvent(handle));
    // A session activated in an archived Project after its cleanup (an activation that was still running) is Deactivated again.
    unsubscribers.push(cleanup.start());
    if (hubStoreConnected()) {
      later(syncAll(registry, cleanup));
    }
    return () => {
      stopped = true;
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }
    };
  });
