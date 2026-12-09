/**
 * What reading each Workspace project's file gave (see `host/projectResolution.ts`): written at startup hydration and
 * when a Workspace project is added or re-read; read by everything that resolves a Project to a Session cwd.
 */
import { OS } from '@lib/context-services';
import { readWorkspaceFolders } from '@lib/hoa-home';
import { Effect, Redacted, Schema } from 'effect';
import type { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { MOUNTED_AGENT_LAUNCH_TARGETS } from '../host/agentLaunchTarget.ts';
import { resolveProject } from '../host/projectResolution.ts';
import type { Project, ProjectResolution, WorkspaceFileState, WorkspaceFileStates } from '../host/projectResolution.ts';
import { findProject } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { hydrateTrackedSessions } from './trackedSessions/index.ts';

export const workspaceFilesAtom = Atom.make<WorkspaceFileStates>({}).pipe(
  Atom.withLabel('workspaceFiles'),
  Atom.keepAlive,
);

/** A Project could not be used as a Session cwd: its Workspace file is unresolvable (or not read yet). */
export class ProjectUnresolved extends Schema.TaggedError<ProjectUnresolved>()('ProjectUnresolved', {
  message: Schema.String,
}) {}

/** Reads one Workspace file into its state. Never fails: a failure is the `Failed` state, logged without the path. */
export const readWorkspaceFileState = Effect.fn('readWorkspaceFileState')(function* (
  workspaceFile: string,
  homeScoped: boolean,
) {
  if (homeScoped) {
    const path = yield* Path;
    const os = yield* OS;
    const relative = path.relative(path.resolve(os.homedir()), path.resolve(workspaceFile));
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      return {
        _tag: 'Failed',
        message: 'Workspace files must be inside your home directory.',
      } satisfies WorkspaceFileState;
    }
  }
  return yield* readWorkspaceFolders(workspaceFile).pipe(
    Effect.map((folders): WorkspaceFileState => ({ _tag: 'Resolved', folders })),
    Effect.catchTag('WorkspaceFileUnresolvable', error =>
      Effect.logWarning('workspace file unresolvable', error.reason).pipe(
        Effect.annotateLogs({ workspaceFile: Redacted.make(workspaceFile) }),
        Effect.as<WorkspaceFileState>({ _tag: 'Failed', message: error.message }),
      ),
    ),
  );
});

export const setWorkspaceFileState = (
  registry: AtomRegistry.AtomRegistry,
  workspaceFile: string,
  state: WorkspaceFileState,
): void => {
  registry.set(workspaceFilesAtom, { ...registry.get(workspaceFilesAtom), [workspaceFile]: state });
};

/** (Re)reads every Workspace file among `projects` concurrently and stores the states. */
export const loadWorkspaceFileStates = (
  registry: AtomRegistry.AtomRegistry,
  projects: readonly Project[],
): Effect.Effect<void, never, FileSystem | Path | OS> =>
  Effect.forEach(
    projects.flatMap(project =>
      project.kind === 'workspace' && project.workspaceFile !== null ? [project.workspaceFile] : [],
    ),
    workspaceFile =>
      Effect.flatMap(readWorkspaceFileState(workspaceFile, true), state =>
        Effect.sync(() => {
          setWorkspaceFileState(registry, workspaceFile, state);
        }),
      ),
    { concurrency: 'unbounded', discard: true },
  );

/** `projectId`'s Project resolved against the stored states; `Error` when there is no such Project. */
export const resolveProjectIn = (registry: AtomRegistry.AtomRegistry, projectId: string): ProjectResolution => {
  const project = findProject(registry, projectId);
  return project === undefined
    ? { _tag: 'Error', message: 'This Project no longer exists.' }
    : resolveProject(project, registry.get(workspaceFilesAtom));
};

/**
 * Re-reads a Workspace project's file, so a session created or imported now sees the file's current folders and an errored
 * Project the user fixed comes back. When it becomes usable (it was not ready before), its Tracked sessions hydrate.
 * A directory Project is a no-op. Never fails.
 */
export const refreshWorkspaceProject = Effect.fn('refreshWorkspaceProject')(function* (
  registry: AtomRegistry.AtomRegistry,
  projectId: string,
) {
  const project = findProject(registry, projectId);
  if (project?.kind !== 'workspace' || project.workspaceFile === null) return false;
  const wasReady = resolveProjectIn(registry, projectId)._tag === 'Ready';
  setWorkspaceFileState(
    registry,
    project.workspaceFile,
    yield* readWorkspaceFileState(project.workspaceFile, registry.get(sessionListScopeAtom)._tag === 'Projects'),
  );
  const now = resolveProjectIn(registry, projectId);
  if (!wasReady && now._tag === 'Ready') {
    yield* Effect.forEach(
      MOUNTED_AGENT_LAUNCH_TARGETS,
      launchTarget => hydrateTrackedSessions(registry, launchTarget),
      { discard: true },
    );
  }
  return now._tag === 'Ready';
});

/** The ready resolution of `projectId`, or a {@link ProjectUnresolved} failure naming why it cannot start a session. */
export const requireProjectReady = Effect.fn('requireProjectReady')(function* (
  registry: AtomRegistry.AtomRegistry,
  projectId: string,
) {
  const resolution = resolveProjectIn(registry, projectId);
  if (resolution._tag === 'Ready') return resolution;
  return yield* new ProjectUnresolved({
    message: resolution._tag === 'Error' ? resolution.message : 'The workspace file has not been read yet',
  });
});
