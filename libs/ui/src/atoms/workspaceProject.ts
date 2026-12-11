/** VS Code's window Project: the Workspace cwd becomes a Project the first time a session is tracked under it. */
import { Effect, Redacted } from 'effect';
import type { ChildProcessSpawner } from 'effect/process';
import type { AtomRegistry } from 'effect/reactivity';

import { projectFolderOf } from '../host/gitRepoRoot.ts';
import { hubStore } from '../host/hubStore.ts';
import {
  projectsAtom,
  syncWindowProject,
  windowProjectFolderAtom,
  windowProjectIdAtom,
} from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';

/**
 * VS Code: resolves the Workspace cwd once to the folder its window Project is keyed by (its git repo's primary checkout
 * root, see `gitRepoRoot.ts`; the cwd itself outside git or when git cannot say), keeps it in `windowProjectFolderAtom` and
 * points the window Project at the Project there. A no-op outside the Cwd scope. Never fails.
 */
export const resolveWindowProjectFolder = (
  registry: AtomRegistry.AtomRegistry,
): Effect.Effect<void, never, ChildProcessSpawner.ChildProcessSpawner> => {
  const scope = registry.get(sessionListScopeAtom);
  if (scope._tag !== 'Cwd' || registry.get(windowProjectFolderAtom) !== undefined) return Effect.void;
  return projectFolderOf(scope.cwd).pipe(
    Effect.flatMap(folder =>
      Effect.sync(() => {
        // The git call yields: the window scope may have changed meanwhile, so the folder may be stale.
        const current = registry.get(sessionListScopeAtom);
        if (current._tag === 'Cwd' && current.cwd === scope.cwd) {
          registry.set(windowProjectFolderAtom, folder);
          syncWindowProject(registry, current);
        }
      }),
    ),
  );
};

/**
 * VS Code (Cwd scope): the first Tracked session under the Workspace cwd makes it a Project, if it is not one already. The
 * window's Project is the directory Project at the cwd's git repo root (the cwd itself outside git) with no Additional directories; `ensureProject` is get-or-create
 * and idempotent (an archived match counts as existing). Desktop already requires a Project. Returns the window's Project
 * id, or `undefined` when this is not the Workspace cwd or the hub could not be reached (logged, never blocks tracking).
 */
export const ensureWorkspaceProject = (
  registry: AtomRegistry.AtomRegistry,
  cwd: string,
): Effect.Effect<string | undefined> => {
  const scope = registry.get(sessionListScopeAtom);
  if (scope._tag !== 'Cwd' || scope.cwd !== cwd) return Effect.succeed(undefined);
  // The window already has its Project (possibly at the repo root of a worktree or subfolder window).
  const existing = registry.get(windowProjectIdAtom);
  if (existing !== undefined && registry.get(projectsAtom).some(project => project.id === existing)) {
    return Effect.succeed(existing);
  }
  return hubStore.ensureProject({ cwd: registry.get(windowProjectFolderAtom) ?? cwd }).pipe(
    Effect.tap(project =>
      Effect.sync(() => {
        registry.set(windowProjectIdAtom, project.id);
        if (!registry.get(projectsAtom).some(known => known.id === project.id)) {
          registry.set(projectsAtom, [...registry.get(projectsAtom), project]);
        }
      }),
    ),
    Effect.map(project => project.id),
    Effect.catchCause(cause =>
      Effect.logWarning('workspace Project ensure failed', Redacted.make(cause)).pipe(Effect.as(undefined)),
    ),
  );
};
