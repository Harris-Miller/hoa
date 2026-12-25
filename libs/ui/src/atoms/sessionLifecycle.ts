import { normalizeSessionDirectories } from '@lib/orchestration/harness/sessionDirectories';
import type { SessionDirectories } from '@lib/orchestration/harness/sessionDirectories';
/**
 * Session lifecycle verbs: Activate, Deactivate, Fork, Archive / Unarchive and Rename, as `@lib/orchestration/harness/sessionLifecycle`
 * bound to this window's availability, Selection, Project lookups and Tracked sessions. Delete and Archive a Project are
 * in `sessionTeardown.ts`; reactivation and rescan are in `sessionReactivation.ts`. Plain `(registry, input) => Effect`
 * functions, so any caller (the AtomFns at the React edge, the Idle session sweep, Workspace folders, Import) composes
 * them with ordinary Effect concurrency: one verb's run never interrupts another's.
 */
import { makeSessionLifecycle } from '@lib/orchestration/harness/sessionLifecycle';
import type { LoadFolder } from '@lib/orchestration/harness/sessionLifecycle';
import {
  renameSession,
  rewindSession,
  SessionRewindCursorUnavailable,
  SessionRewindRefused,
  SessionRewindRunningTurn,
  SessionRewindUnavailable,
  unarchiveSession as unarchiveOnHarness,
} from '@lib/orchestration/harness/sessionVerbs';
import { Effect, Exit } from 'effect';

import { hubSessionModeAtom, runHubAction } from '../host/hubControl.ts';
import { fallbackFailureMessage, reopenFailureMessage, resolveLoadCwd, resolveReopenCwd } from '../host/loadCwd.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { requireLaunchTargetUsable } from './backendState.atoms.ts';
import { cancelPrompt } from './chat.atoms.ts';
import { projectsAtom, workspaceFilesAtom } from './projectsState.atoms.ts';
import { clearSelectionOf } from './sessionVerb.ts';
import type { Registry } from './sessionVerb.ts';
import { endSpawnedChildren } from './spawnedSubagent/index.ts';
import { trackSession } from './trackSession.ts';
import { modelPickerPrefsAtom } from './userSettings/userSettingsDocument.atoms.ts';
import { select } from './virtualSession.atoms.ts';
import { readWorkspaceFileState } from './workspaceFiles.atoms.ts';

export { SessionCloseBlocked } from '@lib/orchestration/harness/sessionLifecycle';
export type { ReopenCommit, ReopenOptions, ReopenResult } from '@lib/orchestration/harness/sessionLifecycle';
export {
  renameSession,
  rewindSession,
  SessionRewindCursorUnavailable,
  SessionRewindRefused,
  SessionRewindRunningTurn,
  SessionRewindUnavailable,
};

/** Run `one` (which logs its own failure) for each target in order, continuing past failures; then fail with the first. */
export const forEachTargetContinuing = Effect.fnUntraced(function* <E, R>(
  targets: readonly SessionTarget[],
  one: (target: SessionTarget) => Effect.Effect<void, E, R>,
) {
  const exits = yield* Effect.forEach(targets, target => Effect.exit(one(target)), { concurrency: 1 });
  const failed = exits.find(Exit.isFailure);
  if (failed !== undefined) {
    return yield* failed;
  }
});

/**
 * Activate's Additional directories: when the session was created from a Workspace file that still resolves, that file's
 * current folders minus the stored cwd (so edits to the file apply on resume); otherwise the stored list. Any failure to
 * read it falls back to the stored list, never blocks the activation.
 */
const currentWorkspaceDirectories = Effect.fn('currentWorkspaceDirectories')(function* (
  stored: SessionDirectories,
  cwd: string | undefined,
) {
  const { workspaceFile } = stored;
  // The user's own list (desktop ADR 0024) is not replaced by what the file holds now.
  if (workspaceFile === undefined || cwd === undefined || stored.directoriesEdited === true) {
    return stored;
  }
  const state = yield* readWorkspaceFileState(workspaceFile, false);
  if (state._tag === 'Failed') {
    return stored;
  }
  return normalizeSessionDirectories({
    additionalDirectories: state.folders.filter(folder => folder !== cwd),
    workspaceFile,
  });
});

const {
  activateSession,
  archiveSession: archiveOnHarness,
  deactivateSession,
  forkSession,
  reopenSession,
} = makeSessionLifecycle({
  // Arrows, not the imports themselves: this module sits in import cycles, so read them when a hook runs.
  cancelPrompt: (registry, target) => cancelPrompt(registry, target),
  clearSelection: (registry, sessionId) => clearSelectionOf(registry, sessionId),
  endSpawnedChildren: (registry, target) => endSpawnedChildren(registry, target),
  loadFolder: (registry, { cwd, launchTarget, pinnedCwd, projectId }) =>
    pinnedCwd === undefined
      ? Effect.map(
          // A deleted worktree: load from the owning Project's folder this once; the stored cwd is untouched.
          Effect.suspend(() =>
            resolveLoadCwd(
              cwd,
              registry.get(projectsAtom).find(project => project.id === projectId),
              registry.get(workspaceFilesAtom),
            ),
          ),
          (load): LoadFolder =>
            load._tag === 'Unavailable'
              ? load
              : load._tag === 'Fallback'
                ? { _tag: 'Load', cwd: load.cwd, failureMessage: fallbackFailureMessage(load) }
                : { _tag: 'Load', cwd },
        )
      : Effect.map(resolveReopenCwd(launchTarget, pinnedCwd), (load): LoadFolder =>
          load._tag === 'Unavailable' ? load : { _tag: 'Load', cwd, failureMessage: reopenFailureMessage(pinnedCwd) },
        ),
  modelPickerPrefs: (registry, launchTarget) => registry.get(modelPickerPrefsAtom(launchTarget)),
  requireAvailable: (registry, launchTarget) =>
    Effect.suspend(() => {
      const blocked = requireLaunchTargetUsable(atom => registry.get(atom), launchTarget);
      return blocked === undefined ? Effect.void : Effect.fail(blocked);
    }),
  select: (registry, sessionId) => select(registry, { _tag: 'Session', sessionId }),
  trackSession: (registry, launchTarget, historyEntry, options) =>
    trackSession(registry, launchTarget, historyEntry, options),
  workspaceDirectories: currentWorkspaceDirectories,
});

export { activateSession, deactivateSession, forkSession, reopenSession };

export const archiveSession = Effect.fnUntraced(function* (registry: Registry, input: SessionTarget) {
  if (registry.get(hubSessionModeAtom)) yield* runHubAction(registry, { op: 'archiveSession', input });
  else yield* archiveOnHarness(registry, input);
});

export const unarchiveSession = Effect.fnUntraced(function* (registry: Registry, input: SessionTarget) {
  if (registry.get(hubSessionModeAtom)) yield* runHubAction(registry, { op: 'unarchiveSession', input });
  else yield* unarchiveOnHarness(registry, input);
});

/** Archive each target in order, continuing past failures; then fail with the first failure. */
export const archiveSessions = (registry: Registry, targets: readonly SessionTarget[]) =>
  forEachTargetContinuing(targets, target => archiveSession(registry, target));

/** Unarchive each target in order, continuing past failures; then fail with the first failure. */
export const unarchiveSessions = (registry: Registry, targets: readonly SessionTarget[]) =>
  forEachTargetContinuing(targets, target => unarchiveSession(registry, target));
