/**
 * The Project resolution seam (desktop glossary: Workspace project). A Project is a Hub store row with a stable id: a
 * directory (its cwd and default Additional directories) or a Workspace file. This module turns one into the
 * `{cwd, additionalDirectories, workspaceFile?}` a session is created with, so a Workspace file path is never used as a
 * Session cwd. Pure: reading the files is `workspaceFiles.atoms.ts`.
 */
import { isWorkspaceFilePath } from '@lib/hoa-home';
import type { StoreProject } from '@lib/hub/protocol';

import { directoryBasename } from './directoryBasename.ts';

/** A Project as the Hub store holds it (id, name, kind, cwd or Workspace file, default Additional directories, pin and archive times). */
export type Project = StoreProject;

/** The path a Project is rooted at: a directory, or its Workspace file. */
export const projectPath = (project: Project): string =>
  project.kind === 'workspace' ? (project.workspaceFile ?? '') : (project.cwd ?? '');

/** What a Project is: a directory, or a Workspace file. The `project_created` event's only property. */
export const projectKind = (project: Pick<Project, 'kind'>): 'directory' | 'workspace_file' =>
  project.kind === 'workspace' ? 'workspace_file' : 'directory';

/** What reading one Workspace file gave: its folders (in order), or why it cannot be used. */
export type WorkspaceFileState =
  | { readonly _tag: 'Failed'; readonly message: string }
  | { readonly _tag: 'Resolved'; readonly folders: readonly string[] };

/** The read state of every Workspace project by Workspace file path; an absent path was not read yet. */
export type WorkspaceFileStates = Readonly<Record<string, WorkspaceFileState>>;

export type ProjectResolution =
  | { readonly _tag: 'Error'; readonly message: string }
  | { readonly _tag: 'Pending' }
  | {
      readonly _tag: 'Ready';
      /** Rest of the folders, in order; a directory Project's default Additional directories (none unless it has some). */
      readonly additionalDirectories: readonly string[];
      /** The Session cwd: the Project itself, or the Workspace file's first folder. */
      readonly cwd: string;
      readonly workspaceFile?: string;
    };

export const resolveProject = (project: Project, states: WorkspaceFileStates): ProjectResolution => {
  if (project.kind === 'directory') {
    return { _tag: 'Ready', additionalDirectories: project.additionalDirectories, cwd: project.cwd ?? '' };
  }
  const file = project.workspaceFile ?? '';
  const state = Object.hasOwn(states, file) ? states[file] : undefined;
  if (state === undefined) return { _tag: 'Pending' };
  if (state._tag === 'Failed') return { _tag: 'Error', message: state.message };
  const [cwd, ...additionalDirectories] = state.folders;
  return { _tag: 'Ready', additionalDirectories, cwd, workspaceFile: file };
};

/** Whether a record belongs to a Project that can currently be used. Membership is stored: the record's `projectId`. */
export const isReadyProjectRecord = (
  record: { readonly projectId?: string },
  projects: readonly Project[],
  states: WorkspaceFileStates,
): boolean => {
  const project = projects.find(candidate => candidate.id === record.projectId);
  return project !== undefined && resolveProject(project, states)._tag === 'Ready';
};

/**
 * The Project a session created or imported with this cwd and Workspace file belongs to when the caller did not pick one:
 * the Workspace project of its Workspace file, else the directory Project at its cwd with the same Additional directories
 * (any directory Project at that cwd when none matches). `undefined` when there is none.
 *
 * `windowOnly` (VS Code) drops that last fallback: a window never gets a Project whose Additional directories its own
 * session lacks, so only a Project at the cwd with none of its own (or all of the record's) can match.
 *
 * `exact` (a session started in a chosen directory) matches only a directory Project with this very cwd and Additional
 * directories, and never a Workspace project: a different set of directories is not that Project.
 */
export const inferProject = (
  projects: readonly Project[],
  record: {
    readonly additionalDirectories?: readonly string[] | undefined;
    readonly cwd: string;
    readonly workspaceFile?: string | undefined;
  },
  options: { readonly exact?: boolean; readonly windowOnly?: boolean } = {},
): Project | undefined => {
  const { workspaceFile } = record;
  if (options.exact !== true && workspaceFile !== undefined && isWorkspaceFilePath(workspaceFile)) {
    const workspace = projects.find(project => project.workspaceFile === workspaceFile);
    if (workspace !== undefined) return workspace;
  }
  const atCwd = projects.filter(project => project.kind === 'directory' && project.cwd === record.cwd);
  const wanted = [...new Set(record.additionalDirectories ?? [])].toSorted().join('\n');
  const same = atCwd.find(project => project.additionalDirectories.toSorted().join('\n') === wanted);
  if (options.exact === true) return same;
  return (
    same ??
    atCwd.find(project => project.additionalDirectories.length === 0) ??
    (options.windowOnly === true ? undefined : atCwd[0])
  );
};

/**
 * The Project a record belongs to: its stored `projectId` (no cwd matching, so an archived or missing Project reads as
 * none), else {@link inferProject} for a record with no stored membership. A Project folded into another (`folds`, see
 * `projectFolds.ts`) reads as the Project it is folded into.
 */
export const projectOfRecord = (
  projects: readonly Project[],
  record: Parameters<typeof inferProject>[1] & { readonly projectId?: string | undefined },
  folds: ReadonlyMap<string, string> = new Map(),
): Project | undefined => {
  const projectId = record.projectId === undefined ? undefined : (folds.get(record.projectId) ?? record.projectId);
  return projectId === undefined ? inferProject(projects, record) : projects.find(project => project.id === projectId);
};

/** A Project's display name: its stored name. */
export const projectLabel = (project: Pick<Project, 'name'>): string => project.name;

/** The directory a path lives in (a Workspace file's directory, a directory's parent), trailing separators stripped. */
export const projectParentPath = (path: string): string => {
  const trimmed = path.replace(/[/\\]+$/u, '');
  return trimmed.slice(0, Math.max(0, trimmed.length - directoryBasename(path).length)).replace(/[/\\]+$/u, '');
};
