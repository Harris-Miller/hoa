import { Effect, Exit, Redacted } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { hubSessionModeAtom } from '../host/hubControl.ts';
import type { Project } from '../host/projectResolution.ts';
import { dropProjectRows, projectMembershipAtom } from './projects.atoms.ts';
import { projectsAtom } from './projectsState.atoms.ts';
import { archiveProjectLocally } from './sessionTeardown.ts';
import { virtualMaterializingAtom } from './virtualSession.atoms.ts';

/** How long a failed or raced cleanup waits before it is tried again, and how many tries in a row before it waits for the next Projects change or reconnect. */
export const ARCHIVE_CLEANUP_RETRY_MS = 5000;
export const ARCHIVE_CLEANUP_MAX_RETRIES = 10;

const hasActiveSessions = (registry: AtomRegistry.AtomRegistry, projectId: string): boolean =>
  !registry.get(hubSessionModeAtom) && registry.get(projectMembershipAtom(projectId)).activeSessions.length > 0;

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
    if (!exit.value || hasActiveSessions(registry, projectId)) return false;
    dropProjectRows(registry, projectId);
    return true;
  });

/** Archived Projects that have an Active session, as one comparable value: it changes when an activation lands in one. */
const archivedWithActiveSessionsAtom = Atom.make(get =>
  get(projectsAtom)
    .filter(project => project.archivedAt !== null && get(projectMembershipAtom(project.id)).activeSessions.length > 0)
    .map(project => project.id)
    .join(','),
);

/**
 * The cleanup of archived Projects of one hydration: which ones it has fully cleaned up after (no Active session left,
 * Selected reset, Handoff sources cleared) and the bounded retry of those it could not. `rerun` schedules another Projects
 * sync, which calls `run` and then `report`.
 */
export const makeArchivedProjectCleanup = (registry: AtomRegistry.AtomRegistry, rerun: () => void) => {
  const cleanedUp = new Set<string>();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;
  let stopped = false;

  return {
    /**
     * Forgets Projects that are no longer archived and cleans the archived ones not yet clean, or with an Active session
     * again (an activation that finished after the archive). A Project is remembered as clean only after its cleanup
     * succeeded. Resolves whether every archived Project is clean.
     */
    run: Effect.fn('archivedProjectCleanup.run')(function* (projects: readonly Project[]) {
      let clean = true;
      for (const project of projects) {
        if (project.archivedAt === null) {
          cleanedUp.delete(project.id);
        } else if (!cleanedUp.has(project.id) || hasActiveSessions(registry, project.id)) {
          cleanedUp.delete(project.id);
          if (yield* cleanUpArchivedProject(registry, project.id)) {
            cleanedUp.add(project.id);
          } else {
            clean = false;
          }
        }
      }
      return clean;
    }),

    /** The outcome of a Projects sync: a clean one restores the retry budget, an unclean one schedules one retry after a pause. */
    report: (clean: boolean): void => {
      if (clean) {
        retries = 0;
        return;
      }
      if (retryTimer !== undefined || stopped || retries >= ARCHIVE_CLEANUP_MAX_RETRIES) return;
      retries += 1;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        rerun();
      }, ARCHIVE_CLEANUP_RETRY_MS);
    },

    /** Every Hub store event starts a fresh retry budget. */
    resetRetries: (): void => {
      retries = 0;
    },

    /** Rerun after local activation or Materialize settles. */
    start: (): (() => void) => {
      const unsubscribe = registry.get(hubSessionModeAtom)
        ? registry.subscribe(virtualMaterializingAtom, materializing => {
            if (
              !materializing &&
              registry.get(projectsAtom).some(project => project.archivedAt !== null && !cleanedUp.has(project.id))
            ) {
              rerun();
            }
          })
        : registry.subscribe(archivedWithActiveSessionsAtom, ids => {
            if (ids !== '') rerun();
          });
      return () => {
        stopped = true;
        clearTimeout(retryTimer);
        unsubscribe();
      };
    },
  };
};
