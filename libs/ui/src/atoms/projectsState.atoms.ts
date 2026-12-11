/** Project state read by many modules, kept apart from the verbs in `projects.atoms.ts` so the two never import each other in a cycle. Why this is a separate file: `docs/adr/0017-read-side-state-files-keep-entity-verbs-acyclic.md`. */
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { compareProjects } from '../host/groupAndSortSessionsForNav.ts';
import { effectiveFolds } from '../host/projectFolds.ts';
import type { ProjectFolds } from '../host/projectFolds.ts';
import type { Project, WorkspaceFileStates } from '../host/projectResolution.ts';
import { showArchivedAtom } from './userSettings/userSettingsDocument.atoms.ts';

/** Every Project in the Hub store, archived ones included (they appear with Show archived). */
export const projectsAtom = Atom.make<readonly Project[]>([]).pipe(Atom.withLabel('projects'), Atom.keepAlive);

/**
 * The git-derived pairs of existing linked-worktree Projects and their repo's primary Project (`worktreeFolds`), keyed by
 * the linked Project's id. Never persisted; recomputed on each Projects sync. Empty until the first sync, or where git
 * cannot say. Read `projectFoldsAtom`, which adds the archive-state rule.
 */
export const worktreeFoldsAtom = Atom.make<ProjectFolds>(new Map()).pipe(
  Atom.withLabel('worktreeFolds'),
  Atom.keepAlive,
);

/**
 * Settles when the newest worktree fold lookup (which runs off the sync chain, as git can be slow) has landed. Group
 * actions wait on it so they never act on membership older than the Projects they see.
 */
export const worktreeFoldsLookupAtom = Atom.make<Promise<void>>(Promise.resolve()).pipe(
  Atom.withLabel('worktreeFoldsLookup'),
  Atom.keepAlive,
);

/** Waits until no fold lookup is pending (re-checks, as a newer lookup may start meanwhile). */
export const awaitWorktreeFolds = async (registry: AtomRegistry.AtomRegistry): Promise<void> => {
  const pending = registry.get(worktreeFoldsLookupAtom);
  await pending;
  if (registry.get(worktreeFoldsLookupAtom) !== pending) await awaitWorktreeFolds(registry);
};

/** The folds that hold now (see `host/projectFolds.ts`): what every view and action of a folded group reads. */
export const projectFoldsAtom = Atom.make((get): ProjectFolds =>
  effectiveFolds(get(projectsAtom), get(worktreeFoldsAtom)),
).pipe(Atom.withLabel('projectFolds'), Atom.keepAlive);

/** True once the Hub store's Projects were read. Stays false while the hub is unavailable, so Project writes stay disabled. */
export const projectsLoadedAtom = Atom.make(false).pipe(Atom.withLabel('projectsLoaded'), Atom.keepAlive);

/** The Projects Session History and the pickers show: every Project that is not archived. */
export const activeProjectsAtom = Atom.make((get): readonly Project[] =>
  get(projectsAtom).filter(project => project.archivedAt === null),
).pipe(Atom.keepAlive);

/** What the pickers offer: the Projects shown (archived with Show archived), minus those folded into their primary, which speaks for them. */
export const pickerProjectsAtom = Atom.make((get): readonly Project[] => {
  const folds = get(projectFoldsAtom);
  return (get(showArchivedAtom) ? get(projectsAtom) : get(activeProjectsAtom))
    .filter(project => !folds.has(project.id))
    .toSorted(compareProjects);
}).pipe(Atom.keepAlive);

/**
 * VS Code: the id of the window's Project (the directory Project at the Workspace cwd with no Additional directories), once
 * one exists. Its sessions are listed whether or not the Project is archived on desktop.
 */
export const windowProjectIdAtom = Atom.make<string | undefined>(undefined).pipe(
  Atom.withLabel('windowProjectId'),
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
 * VS Code: points the window Project at the directory Project at the Workspace cwd that has no Additional directories (none
 * when there is no such Project yet; it is created when the first session is tracked). Other Projects at the same cwd, with
 * Additional directories of their own, are never the window's. A no-op outside VS Code's Cwd scope.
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
          project.kind === 'directory' && project.cwd === scope.cwd && project.additionalDirectories.length === 0,
      )?.id,
  );
};
