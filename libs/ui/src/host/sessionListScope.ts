import { isReadyProjectRecord } from './projectResolution.ts';
import type { Project, WorkspaceFileStates } from './projectResolution.ts';

/** Session History scope: desktop uses Projects eligibility; VS Code sets Cwd/Skip from the Workspace. */
export type SessionListScope =
  | { readonly _tag: 'Cwd'; readonly cwd: string }
  | { readonly _tag: 'Projects' }
  | { readonly _tag: 'Skip' };

export const projectsSessionListScope: SessionListScope = { _tag: 'Projects' };

/** Only the desktop Projects scope lists every Project; VS Code (Cwd/Skip) lists its window Project's sessions only. */
export const scopeReadsProjects = (scope: SessionListScope): boolean => scope._tag === 'Projects';

/**
 * Whether a history row belongs to the current host scope. Desktop lists the rows of its (unarchived) ready Projects; VS Code
 * lists the rows of its window's Project (`windowProjectId`), whether or not that Project is archived on desktop.
 */
export const rowInSessionListScope = (
  scope: SessionListScope,
  projects: readonly Project[],
  states: WorkspaceFileStates,
  row: { readonly projectId?: string },
  windowProjectId?: string,
): boolean => {
  switch (scope._tag) {
    case 'Projects':
      return isReadyProjectRecord(row, projects, states);
    case 'Cwd':
      return windowProjectId !== undefined && row.projectId === windowProjectId;
    case 'Skip':
      return false;
  }
};

export const sessionListScopeFromPaths = (paths: readonly string[]): SessionListScope => {
  if (paths.length === 0) {
    return { _tag: 'Skip' };
  }
  const [cwd] = paths;
  return { _tag: 'Cwd', cwd };
};
