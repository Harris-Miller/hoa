/**
 * Desktop Sessions panel grouping: one group per Project, always present even with no rows. A row belongs to the Project its
 * stored `projectId` names; rows with none are not grouped. VS Code Session History does not group; it lists the window
 * Project's sessions.
 */

import { compareHistoryEntries } from './acpSessionBootstrap.ts';
import type { NormalizedSessionInfo } from './acpSessionBootstrap.ts';
import type { Project } from './projectResolution.ts';

export type NavSessionGroup<T extends NormalizedSessionInfo = NormalizedSessionInfo> = {
  readonly project: Project;
  readonly sessions: readonly T[];
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export const navSessionGroupStableKey = <T extends NormalizedSessionInfo>(group: NavSessionGroup<T>): string =>
  group.project.id;

/** Pinned Projects first (in pin order), then by name (case-insensitive, numeric); ties by id so the order is stable. */
export const compareProjects = (left: Project, right: Project): number => {
  if (left.pinnedAt !== null || right.pinnedAt !== null) {
    if (left.pinnedAt === null) return 1;
    if (right.pinnedAt === null) return -1;
    if (left.pinnedAt !== right.pinnedAt) return left.pinnedAt - right.pinnedAt;
  }
  return collator.compare(left.name, right.name) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
};

/**
 * Group history for desktop nav by Project; sessions within a group in Session History order. `folds` (linked Project id ->
 * primary Project id, see `worktreeFolds`) shows a linked-worktree Project's rows in its primary Project's group instead of
 * a group of its own; a fold whose either side is not in `projects` (archived and hidden, say) is ignored. Display only.
 */
export const groupAndSortSessionsForNav = <T extends NormalizedSessionInfo>(
  history: readonly T[],
  projects: readonly Project[],
  folds: ReadonlyMap<string, string> = new Map(),
): readonly NavSessionGroup<T>[] => {
  const listed = new Set(projects.map(project => project.id));
  const target = (id: string): string => {
    const primary = folds.get(id);
    return primary !== undefined && listed.has(primary) ? primary : id;
  };
  const byId = new Map<string, T[]>(projects.map(project => [project.id, []]));
  for (const entry of history) {
    if (entry.projectId !== undefined) byId.get(target(entry.projectId))?.push(entry);
  }
  return projects
    .filter(project => target(project.id) === project.id)
    .toSorted(compareProjects)
    .map(project => ({ project, sessions: (byId.get(project.id) ?? []).toSorted(compareHistoryEntries) }));
};
