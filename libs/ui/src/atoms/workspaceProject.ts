/** VS Code's window Project: the Workspace cwd becomes a Project the first time a session is tracked under it. */
import { Effect, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { hubStore } from '../host/hubStore.ts';
import { projectsAtom, windowProjectIdAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';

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
