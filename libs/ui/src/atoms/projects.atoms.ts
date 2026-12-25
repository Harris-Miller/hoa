/**
 * Projects: the Hub store's Projects for all launch targets, hydrated and kept current by `harnessHydration.ts`. A Project has a
 * stable id and a name; sessions belong to it by `projectId`, never by cwd. Never grown from rows or probe cwds.
 */
import { defaultProjectName, WORKSPACE_FILE_EXTENSION } from '@lib/hoa-home';
import { MOUNTED_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { replaceSessionHistory } from '@lib/orchestration/harness/harnessStateTransitions';
import type { StoreError } from '@lib/orchestration/protocol';
import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import {
  projectCreated,
  projectDirectoriesChanged,
  projectPinned,
  projectReloaded,
  projectRenamed,
  projectRepicked,
  projectUnarchived,
  projectUnpinned,
} from '../analytics/catalog.ts';
import { captureEvent, trackEvent } from '../analytics/trackEvent.ts';
import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { projectFolderOf } from '../host/gitRepoRoot.ts';
import { HoaStateUnavailable } from '../host/hoaStateUnavailable.ts';
import { hubSessionModeAtom } from '../host/hubControl.ts';
import { hubStore } from '../host/hubStore.ts';
import { projectCaption } from '../host/projectParentCaption.ts';
import { projectKind, projectLabel, projectPath, resolveProject } from '../host/projectResolution.ts';
import type { Project } from '../host/projectResolution.ts';
import { projectMembership } from '../host/projectSessions.ts';
import type { ProjectMembership } from '../host/projectSessions.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { findProject, projectsAtom, projectsLoadedAtom, workspaceFilesAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { isChildIn, subagentLinksAtom } from './spawnedSubagent/links.ts';
import { hydrateTrackedSessions, restampTrackedSessions } from './trackedSessions/index.ts';
import { virtualSessionAtom } from './virtualSession.atoms.ts';
import {
  ProjectUnresolved,
  readWorkspaceFileState,
  refreshWorkspaceProject,
  setWorkspaceFileState,
} from './workspaceFiles.atoms.ts';
import { ownedSessionKeysAtom } from './workstreams.atoms.ts';

export {
  activeProjectsAtom,
  pickerProjectsAtom,
  projectsAtom,
  projectsLoadedAtom,
  windowProjectIdAtom,
} from './projectsState.atoms.ts';

/**
 * How a Project is presented: its name, what tells it apart from same-name Projects (its caption), and the reason a
 * Workspace project cannot be used (`error`).
 */
export const projectDisplayAtom = Atom.family((projectId: string) =>
  Atom.make(get => {
    const project = get(projectsAtom).find(candidate => candidate.id === projectId);
    if (project === undefined) return { caption: undefined, error: undefined, label: '' };
    const resolution = resolveProject(project, get(workspaceFilesAtom));
    return {
      caption: projectCaption(project, get(projectsAtom)),
      error: resolution._tag === 'Error' ? resolution.message : undefined,
      label: projectLabel(project),
    };
  }).pipe(Atom.keepAlive),
);

/** Membership of a Project: its active sessions (what Archive closes) and whether Selected / the Bound Virtual belong to it. */
export const projectMembershipAtom = Atom.family((projectId: string) =>
  Atom.make((get): ProjectMembership => {
    const links = get(subagentLinksAtom);
    return projectMembership(
      MOUNTED_AGENT_LAUNCH_TARGETS.map(launchTarget => ({
        launchTarget,
        snapshot: get(backendHarnessSnapshotAtom(launchTarget)),
      })),
      get(virtualSessionAtom),
      get(selectedAtom),
      projectId,
      session => isChildIn(links, session),
    );
  }).pipe(Atom.keepAlive),
);

/** Rereads the Hub store's Projects into state, and each new Workspace project's file. */
export const refreshProjects = Effect.fn('refreshProjects')(function* (registry: AtomRegistry.AtomRegistry) {
  const projects = yield* hubStore.listProjects({});
  registry.set(projectsAtom, projects);
  registry.set(projectsLoadedAtom, true);
  return projects;
});

/** Drops a Project's rows from in-app Session History (they stay in the hub); Workstream-owned sessions stay, as does anything not in the Project. */
export const dropProjectRows = (registry: AtomRegistry.AtomRegistry, projectId: string): void => {
  if (registry.get(hubSessionModeAtom)) return;
  const owned = registry.get(ownedSessionKeysAtom);
  for (const launchTarget of MOUNTED_AGENT_LAUNCH_TARGETS) {
    updateHarnessSnapshot(registry, launchTarget, current =>
      replaceSessionHistory(
        current,
        current.sessionHistory.filter(
          entry => entry.projectId !== projectId || owned.has(`${launchTarget}:${entry.sessionId}`),
        ),
      ),
    );
  }
};

/** What creating a Project did (the telemetry property is its kind). */
export type ProjectAddResult = {
  readonly kind: 'directory' | 'workspace_file';
  readonly project: Project;
  readonly error?: string;
};

/** What the New Project dialog (and Handoff's add-destination) hands over. */
export type NewProject =
  | {
      readonly _tag: 'directory';
      readonly additionalDirectories?: readonly string[];
      readonly cwd: string;
      /** Defaults to the directory's name. */
      readonly name?: string;
    }
  | {
      readonly _tag: 'workspace';
      /** Defaults to the Workspace file's name without its extension. */
      readonly name?: string;
      readonly workspaceFile: string;
    };

const requireLoaded = (registry: AtomRegistry.AtomRegistry) =>
  registry.get(projectsLoadedAtom) ? Effect.void : Effect.die(HoaStateUnavailable.for('Projects'));

/**
 * Creates a Project (refused with `ProjectCollision` when one with the same cwd and Additional directories exists) and
 * hydrates its Tracked sessions. A Workspace file is read first: an unreadable file remains registered as an errored Project.
 */
export const createProjectInApp = Effect.fn('createProjectInApp')(function* (
  registry: AtomRegistry.AtomRegistry,
  input: NewProject,
) {
  yield* requireLoaded(registry);
  // A directory Project is keyed by its git repo's primary checkout root (a worktree or subfolder maps to it); the Additional
  // directories carry over unmapped. A folder outside git, or one git cannot answer for, stays as given.
  const folder = input._tag === 'workspace' ? input.workspaceFile : yield* projectFolderOf(input.cwd);
  const typed = input.name?.trim() ?? '';
  const name = typed === '' ? defaultProjectName(folder) : typed;
  const homeScoped = registry.get(sessionListScopeAtom)._tag === 'Projects';
  if (input._tag === 'workspace') {
    setWorkspaceFileState(
      registry,
      input.workspaceFile,
      yield* readWorkspaceFileState(input.workspaceFile, homeScoped),
    );
  }
  const created = yield* hubStore.createProject(
    input._tag === 'workspace'
      ? { _tag: 'workspace', name, workspaceFile: input.workspaceFile }
      : { _tag: 'directory', additionalDirectories: input.additionalDirectories ?? [], cwd: folder, name },
  );
  yield* refreshProjects(registry);
  yield* Effect.forEach(MOUNTED_AGENT_LAUNCH_TARGETS, launchTarget => hydrateTrackedSessions(registry, launchTarget), {
    discard: true,
  });
  const state = created.workspaceFile === null ? undefined : registry.get(workspaceFilesAtom)[created.workspaceFile];
  return state?._tag === 'Failed'
    ? ({ error: state.message, kind: projectKind(created), project: created } satisfies ProjectAddResult)
    : ({ kind: projectKind(created), project: created } satisfies ProjectAddResult);
});

/**
 * The Project for a path, created when there is none: a directory path (with the Additional directories its Project must
 * have, none by default) gets the idempotent get-or-create at its git repo's primary checkout root (an archived match
 * counts as existing and is returned unchanged); a Workspace file path gets the Workspace project of that file.
 */
export const ensureProjectForPath = Effect.fn('ensureProjectForPath')(function* (
  registry: AtomRegistry.AtomRegistry,
  target: string | { readonly additionalDirectories?: readonly string[] | undefined; readonly cwd: string },
) {
  yield* requireLoaded(registry);
  const { additionalDirectories, cwd: path } =
    typeof target === 'string' ? { additionalDirectories: [], cwd: target } : target;
  const input: NewProject = path.toLowerCase().endsWith(WORKSPACE_FILE_EXTENSION)
    ? { _tag: 'workspace', workspaceFile: path }
    : { _tag: 'directory', additionalDirectories: additionalDirectories ?? [], cwd: path };
  return yield* createProjectInApp(registry, input).pipe(
    Effect.map(result => ({ created: true, project: result.project })),
    Effect.catchTag('ProjectCollision', error =>
      refreshProjects(registry).pipe(
        Effect.flatMap(projects => {
          const project = projects.find(candidate => candidate.id === error.existingProjectId);
          return project === undefined ? Effect.fail(error) : Effect.succeed({ created: false, project });
        }),
      ),
    ),
  );
});

/** {@link ensureProjectForPath}, capturing `project_created` when it made the Project (an existing one records nothing). */
export const ensureProjectForPathTracked = (...args: Parameters<typeof ensureProjectForPath>) =>
  ensureProjectForPath(...args).pipe(
    Effect.tap(result => (result.created ? captureEvent(projectCreated(projectKind(result.project))) : Effect.void)),
  );

/**
 * Re-pick for a Workspace project (typically errored): points it at `to`. The Project keeps its id, so its sessions stay
 * attached; their stored Workspace-file stamp moves with it.
 */
export const repickProject = Effect.fn('repickProject')(function* (
  registry: AtomRegistry.AtomRegistry,
  projectId: string,
  to: string,
) {
  const project = findProject(registry, projectId);
  if (project?.workspaceFile == null) return;
  const from = project.workspaceFile;
  const state = yield* readWorkspaceFileState(to, registry.get(sessionListScopeAtom)._tag === 'Projects');
  if (state._tag === 'Failed') {
    if (from === to) setWorkspaceFileState(registry, from, state);
    return yield* new ProjectUnresolved({ message: state.message });
  }
  yield* requireLoaded(registry);
  if (from !== to) {
    const repicked = yield* hubStore.setProjectWorkspaceFile({ id: projectId, workspaceFile: to });
    for (const launchTarget of MOUNTED_AGENT_LAUNCH_TARGETS) {
      yield* restampTrackedSessions(registry, launchTarget, projectId, from, repicked.workspaceFile ?? to);
    }
  }
  setWorkspaceFileState(registry, to, state);
  yield* refreshProjects(registry);
  yield* Effect.forEach(MOUNTED_AGENT_LAUNCH_TARGETS, launchTarget => hydrateTrackedSessions(registry, launchTarget), {
    discard: true,
  });
});

/**
 * Sets (or clears, with an empty list) a directory Project's default Additional directories. Only new sessions read them:
 * Tracked sessions keep the list they were created with. An edit that would make two Projects identical is refused with
 * `ProjectCollision`.
 */
export const setProjectDirectories = Effect.fn('setProjectDirectories')(function* (
  registry: AtomRegistry.AtomRegistry,
  projectId: string,
  directories: readonly string[],
) {
  yield* requireLoaded(registry);
  const before = findProject(registry, projectId)?.additionalDirectories ?? [];
  const updated = yield* hubStore.setProjectDirectories({ additionalDirectories: directories, id: projectId });
  yield* refreshProjects(registry);
  return {
    changed: updated.additionalDirectories.join('\n') !== before.join('\n'),
    count: updated.additionalDirectories.length,
  };
});

/** Runs one Project change in the hub and rereads the Projects. */
const changeProject = (registry: AtomRegistry.AtomRegistry, change: Effect.Effect<Project, StoreError>) =>
  requireLoaded(registry).pipe(
    Effect.andThen(change),
    Effect.tap(() => refreshProjects(registry)),
  );

export const renameProjectIn = (registry: AtomRegistry.AtomRegistry, projectId: string, name: string) =>
  changeProject(registry, hubStore.renameProject({ id: projectId, name }));
export const pinProjectIn = (registry: AtomRegistry.AtomRegistry, projectId: string) =>
  changeProject(registry, hubStore.pinProject({ id: projectId }));
export const unpinProjectIn = (registry: AtomRegistry.AtomRegistry, projectId: string) =>
  changeProject(registry, hubStore.unpinProject({ id: projectId }));
/** Unarchive restores the Project's sessions to Session History as they were; it reactivates nothing. */
export const unarchiveProjectIn = Effect.fn('unarchiveProjectIn')(function* (
  registry: AtomRegistry.AtomRegistry,
  projectId: string,
) {
  const project = yield* changeProject(registry, hubStore.unarchiveProject({ id: projectId }));
  yield* Effect.forEach(MOUNTED_AGENT_LAUNCH_TARGETS, launchTarget => hydrateTrackedSessions(registry, launchTarget), {
    discard: true,
  });
  return project;
});

export const createProjectsAtoms = ({ atomRuntime }: Pick<HostRuntimeBag, 'atomRuntime'>) => {
  /** Creates a Project: {@link createProjectInApp} under its root span, with the `project_created` event. */
  const createProjectAtomFn = atomRuntime
    .fn((input: NewProject, get: Atom.FnContext) =>
      createProjectInApp(get.registry, input).pipe(
        trackEvent<ProjectAddResult>(
          projectCreated(input._tag === 'workspace' ? 'workspace_file' : 'directory'),
          () => true,
        ),
        Effect.withSpan('createProjectAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  /** The Project for a path, created when there is none (Handoff's add-destination; idempotent). */
  const ensureProjectForPathAtomFn = atomRuntime
    .fn((path: string, get: Atom.FnContext) =>
      ensureProjectForPathTracked(get.registry, path).pipe(
        Effect.map(result => result.project),
        Effect.withSpan('ensureProjectForPathAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  /** Re-reads a Workspace project's file (the errored state's "Reload"); sessions hydrate once it is usable. */
  const reloadProjectAtomFn = atomRuntime
    .fn((projectId: string, get: Atom.FnContext) =>
      refreshWorkspaceProject(get.registry, projectId).pipe(
        trackEvent<boolean>(projectReloaded(), ready => ready),
        Effect.withSpan('reloadProjectAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const repickProjectAtomFn = atomRuntime
    .fn((arg: { readonly projectId: string; readonly to: string }, get: Atom.FnContext) =>
      repickProject(get.registry, arg.projectId, arg.to).pipe(
        trackEvent(projectRepicked()),
        Effect.withSpan('repickProjectAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const setProjectDirectoriesAtomFn = atomRuntime
    .fn((arg: { readonly directories: readonly string[]; readonly projectId: string }, get: Atom.FnContext) =>
      setProjectDirectories(get.registry, arg.projectId, arg.directories).pipe(
        // Only a real change counts: a no-op (same list) records nothing.
        Effect.tap(({ changed, count }) => (changed ? captureEvent(projectDirectoriesChanged(count)) : Effect.void)),
        Effect.asVoid,
        Effect.withSpan('setProjectDirectoriesAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const renameProjectAtomFn = atomRuntime
    .fn((arg: { readonly name: string; readonly projectId: string }, get: Atom.FnContext) =>
      renameProjectIn(get.registry, arg.projectId, arg.name).pipe(
        trackEvent(projectRenamed()),
        Effect.asVoid,
        Effect.withSpan('renameProjectAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const pinProjectAtomFn = atomRuntime
    .fn((projectId: string, get: Atom.FnContext) =>
      pinProjectIn(get.registry, projectId).pipe(
        trackEvent(projectPinned()),
        Effect.asVoid,
        Effect.withSpan('pinProjectAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const unpinProjectAtomFn = atomRuntime
    .fn((projectId: string, get: Atom.FnContext) =>
      unpinProjectIn(get.registry, projectId).pipe(
        trackEvent(projectUnpinned()),
        Effect.asVoid,
        Effect.withSpan('unpinProjectAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const unarchiveProjectAtomFn = atomRuntime
    .fn((projectId: string, get: Atom.FnContext) =>
      unarchiveProjectIn(get.registry, projectId).pipe(
        trackEvent(projectUnarchived()),
        Effect.asVoid,
        Effect.withSpan('unarchiveProjectAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  return {
    createProjectAtomFn,
    ensureProjectForPathAtomFn,
    pinProjectAtomFn,
    reloadProjectAtomFn,
    renameProjectAtomFn,
    repickProjectAtomFn,
    setProjectDirectoriesAtomFn,
    unarchiveProjectAtomFn,
    unpinProjectAtomFn,
  };
};

export { projectPath };
