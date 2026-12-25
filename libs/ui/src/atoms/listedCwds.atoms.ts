import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
/** The rows Session History lists on this host: those eligible for its scope. */
import { Atom } from 'effect/reactivity';

import { hubSessionModeAtom } from '../host/hubControl.ts';
import { rowInSessionListScope } from '../host/sessionListScope.ts';
import { unifiedSessionHistoryAtom, visibleSessionHistoryAtom } from './backendState.atoms.ts';
import { activeProjectsAtom, projectsAtom, windowProjectIdAtom, workspaceFilesAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { ownedSessionKeysAtom, withoutWorkstreamOwned, workstreamOwnedKeysAtom } from './workstreams.atoms.ts';

/**
 * The rows this host lists. On desktop a row must belong to an unarchived Project (its stored `projectId`), so a row that has no group in
 * the nav (a plain session in a folder only a Workspace project lists) is not searchable or adoptable either. VS Code lists
 * the sessions of its window's Project.
 */
const rowsInScope = (get: <A>(atom: Atom.Atom<A>) => A, rows: readonly UnifiedHistoryEntry[]) => {
  const scope = get(sessionListScopeAtom);
  const projects = get(activeProjectsAtom);
  const states = get(workspaceFilesAtom);
  const windowProjectId = get(windowProjectIdAtom);
  return rows.filter(row => rowInSessionListScope(scope, projects, states, row, windowProjectId));
};

/**
 * `rows` in scope, minus sessions a Workstream owns. Only desktop leaves those out: VS Code has no Workstreams Page to list
 * them on, so its window Project's History keeps them.
 */
const listedRows = (get: <A>(atom: Atom.Atom<A>) => A, rows: readonly UnifiedHistoryEntry[]) => {
  const archivedProjects = get(hubSessionModeAtom)
    ? new Set(
        get(projectsAtom)
          .filter(project => project.archivedAt !== null)
          .map(project => project.id),
      )
    : undefined;
  const owned = get(ownedSessionKeysAtom);
  const inScope = rowsInScope(get, rows).filter(
    row =>
      row.projectId === undefined ||
      archivedProjects?.has(row.projectId) !== true ||
      owned.has(`${row.launchTarget}:${row.sessionId}`),
  );
  return get(sessionListScopeAtom)._tag === 'Projects'
    ? withoutWorkstreamOwned(inScope, get(workstreamOwnedKeysAtom))
    : inScope;
};

/** Eligible Session History rows (archived included). */
export const listedSessionHistoryAtom = Atom.make(get => listedRows(get, get(unifiedSessionHistoryAtom))).pipe(
  Atom.keepAlive,
);

/** Like `listedSessionHistoryAtom`, with archived rows hidden unless Show archived is on. */
export const visibleListedSessionHistoryAtom = Atom.make(get => listedRows(get, get(visibleSessionHistoryAtom))).pipe(
  Atom.keepAlive,
);
