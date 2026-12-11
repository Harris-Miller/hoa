/** Project state read by many modules, kept apart from the verbs in `projects.atoms.ts` so the two never import each other in a cycle. Why this is a separate file: `docs/adr/0017-read-side-state-files-keep-entity-verbs-acyclic.md`. */
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { compareProjects } from '../host/groupAndSortSessionsForNav.ts';
import type { Project, WorkspaceFileStates } from '../host/projectResolution.ts';
import { showArchivedAtom } from './userSettings/userSettingsDocument.atoms.ts';

/** Every Project in the Hub store, archived ones included (they appear with Show archived). */
export const projectsAtom = Atom.make<readonly Project[]>([]).pipe(Atom.withLabel('projects'), Atom.keepAlive);

/** True once the Hub store's Projects were read. Stays false while the hub is unavailable, so Project writes stay disabled. */
export const projectsLoadedAtom = Atom.make(false).pipe(Atom.withLabel('projectsLoaded'), Atom.keepAlive);

/** The Projects Session History and the pickers show: every Project that is not archived. */
export const activeProjectsAtom = Atom.make((get): readonly Project[] =>
  get(projectsAtom).filter(project => project.archivedAt === null),
).pipe(Atom.keepAlive);

export const pickerProjectsAtom = Atom.make((get): readonly Project[] =>
  (get(showArchivedAtom) ? get(projectsAtom) : get(activeProjectsAtom)).toSorted(compareProjects),
).pipe(Atom.keepAlive);

/**
 * VS Code: the id of the window's Project (the directory Project at the Workspace cwd with no Additional directories), once
 * one exists. Its sessions are listed whether or not the Project is archived on desktop.
 */
export const windowProjectIdAtom = Atom.make<string | undefined>(undefined).pipe(
  Atom.withLabel('windowProjectId'),
  Atom.keepAlive,
);

/**
 * VS Code: the folder the window's Project is keyed by: the Workspace cwd's git repo primary checkout root (a worktree or
 * subfolder window maps to it). `undefined` until resolved (the cwd itself is used meanwhile) and when git cannot say.
 */
export const windowProjectFolderAtom = Atom.make<string | undefined>(undefined).pipe(
  Atom.withLabel('windowProjectFolder'),
  Atom.keepAlive,
);

/** The Workspace file of each Workspace project as last read, keyed by file path. Verbs that (re)read them are in `workspaceFiles.atoms.ts`. */
export const workspaceFilesAtom = Atom.make<WorkspaceFileStates>({}).pipe(
  Atom.withLabel('workspaceFiles'),
  Atom.keepAlive,
);

export const findProject = (registry: AtomRegistry.AtomRegistry, projectId: string | undefined): Project | undefined =>
  projectId === undefined ? undefined : registry.get(projectsAtom).find(project => project.id === projectId);

/**
 * VS Code: points the window Project at the directory Project at the Workspace cwd's repo root (`windowProjectFolderAtom`,
 * else the cwd) that has no Additional directories (none when there is no such Project yet; it is created when the first
 * session is tracked). Other Projects at the same folder, with Additional directories of their own, are never the window's. A no-op outside VS Code's Cwd scope.
 */
export const syncWindowProject = (
  registry: AtomRegistry.AtomRegistry,
  scope: { readonly _tag: string; readonly cwd?: string },
): void => {
  if (scope._tag !== 'Cwd') return;
  registry.set(
    windowProjectIdAtom,
    registry
      .get(projectsAtom)
      .find(
        project =>
          project.kind === 'directory' &&
          project.cwd === (registry.get(windowProjectFolderAtom) ?? scope.cwd) &&
          project.additionalDirectories.length === 0,
      )?.id,
  );
};
