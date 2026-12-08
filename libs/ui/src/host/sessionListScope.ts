import type { ListSessionsRequest } from '@lib/effect-acp';

import { declaresSessionIndex } from './agentCapabilities.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { isReadyProjectRecord, resolvedProjectCwds } from './projectResolution.ts';
import type { Project, WorkspaceFileStates } from './projectResolution.ts';

/** Session History scope: desktop uses Projects eligibility; VS Code sets Cwd/Skip from the Workspace. */
export type SessionListScope =
  | { readonly _tag: 'Cwd'; readonly cwd: string }
  | { readonly _tag: 'Projects' }
  | { readonly _tag: 'Skip' };

export const projectsSessionListScope: SessionListScope = { _tag: 'Projects' };

/** Only the desktop Projects scope lists every Project; VS Code (Cwd/Skip) lists its window Project's sessions only. */
export const scopeReadsProjects = (scope: SessionListScope): boolean => scope._tag === 'Projects';

/** The cwds Session History shows under `scope`; a Workspace project lists its resolved first folder (none while errored). */
export const listCwdsForScope = (
  scope: SessionListScope,
  projects: readonly Project[],
  states: WorkspaceFileStates,
): readonly string[] => {
  switch (scope._tag) {
    case 'Cwd':
      return [scope.cwd];
    case 'Projects':
      return resolvedProjectCwds(projects, states);
    case 'Skip':
      return [];
  }
};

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

/** Page size asked of `session/list`: the smaller of Claude's (200) and Codex's (100) clamps; other providers ignore it. */
export const SESSION_LIST_PAGE_LIMIT = 100;

/** AIR session index list filter: always all rows; Show archived filters in the app (libs/ui ADR-0008). */
const sessionListArchivedAll = {
  _meta: {
    jetbrains: {
      air: {
        list: { archived: 'all', limit: SESSION_LIST_PAGE_LIMIT },
        version: 1,
      },
    },
  },
} satisfies { readonly _meta: NonNullable<ListSessionsRequest['_meta']> };

export const sessionListScopeFromPaths = (paths: readonly string[]): SessionListScope => {
  if (paths.length === 0) {
    return { _tag: 'Skip' };
  }
  const [cwd] = paths;
  return { _tag: 'Cwd', cwd };
};

/** `session/list` payload for one cwd: the AIR meta only for launch targets declaring `sessionIndex`; plain ACP otherwise. */
export const listSessionsPayload = (launchTarget: AgentLaunchTarget, cwd: string) =>
  declaresSessionIndex(launchTarget) ? { ...sessionListArchivedAll, cwd } : { cwd };

export type ListSessionsPayload = ReturnType<typeof listSessionsPayload>;
