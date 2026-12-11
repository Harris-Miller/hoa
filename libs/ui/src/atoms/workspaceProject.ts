import type { HostServices } from '@lib/context-services';
/** VS Code's window Project: the Workspace cwd becomes a Project the first time a session is tracked under it. */
import { Effect, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { inferProjectByWorktree } from '../host/gitWorktree.ts';
import { hubStore } from '../host/hubStore.ts';
import { projectsAtom, windowProjectIdAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';

/**
 * VS Code window on a linked git worktree: points the window Project at the existing Project of its repo (primary checkout
 * first, see `gitWorktree.ts`) instead of making a second one. Does nothing when the Workspace cwd already has its own
 * window Project, is not a linked worktree, or no Project is in that repo (the window then gets its own on first track).
 */
export const foldWindowProject = (registry: AtomRegistry.AtomRegistry): Effect.Effect<boolean, never, HostServices> => {
  const scope = registry.get(sessionListScopeAtom);
  if (scope._tag !== 'Cwd') return Effect.succeed(false);
  const projects = registry.get(projectsAtom);
  const own = projects.some(
    project => project.kind === 'directory' && project.cwd === scope.cwd && project.additionalDirectories.length === 0,
  );
  if (own) return Effect.succeed(false);
  return inferProjectByWorktree(projects, { additionalDirectories: [], cwd: scope.cwd }, { windowOnly: true }).pipe(
    Effect.map(owner => {
      if (owner === undefined) return false;
      // The git calls yield: the window scope or Projects may have changed meanwhile, so the owner may be stale.
      const current = registry.get(sessionListScopeAtom);
      if (current._tag !== 'Cwd' || current.cwd !== scope.cwd) return false;
      if (!registry.get(projectsAtom).some(project => project.id === owner.id)) return false;
      registry.set(windowProjectIdAtom, owner.id);
      return true;
    }),
  );
};

/**
 * VS Code (Cwd scope): the first Tracked session under the Workspace cwd makes it a Project, if it is not one already. The
 * window's Project is the directory Project at that cwd with no Additional directories; `ensureProject` is get-or-create
 * and idempotent (an archived match counts as existing). Desktop already requires a Project. Returns the window's Project
 * id, or `undefined` when this is not the Workspace cwd or the hub could not be reached (logged, never blocks tracking).
 */
export const ensureWorkspaceProject = (
  registry: AtomRegistry.AtomRegistry,
  cwd: string,
): Effect.Effect<string | undefined> => {
  const scope = registry.get(sessionListScopeAtom);
  if (scope._tag !== 'Cwd' || scope.cwd !== cwd) return Effect.succeed(undefined);
  // A window on a linked git worktree was folded into its repo's Project (`foldWindowProject`): it gets no Project of its own.
  const folded = registry.get(windowProjectIdAtom);
  if (folded !== undefined && registry.get(projectsAtom).some(project => project.id === folded)) {
    return Effect.succeed(folded);
  }
  return hubStore.ensureProject({ cwd }).pipe(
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
