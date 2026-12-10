/**
 * Folded Projects: existing Projects for linked git worktrees shown and acted on as one with the primary checkout's
 * Project of the same repo (see `worktreeFolds` for how pairs are found). A pure alias over stored Projects: nothing is
 * rewritten, so every Project, session, `projectId` and cwd stays as it is, and a fold that stops holding simply dissolves.
 *
 * Semantics, shared by every view and action (Sessions panel, pickers, membership, Archive, Unarchive):
 * - a linked Project is folded only while it and its primary are both active or both archived (one archived on its own is a
 *   deliberately separate Project and never merges);
 * - the primary speaks for the group: its name, pin and archive state are the group's; a Project folded into it is hidden
 *   from the pickers and its sessions list under the primary;
 * - Archive and Unarchive of the primary apply to every Project folded into it (members first on Archive, so a failure part
 *   way leaves them as separate archived Projects, never as a half-active group).
 */
import type { Project } from './projectResolution.ts';

/** `linked Project id -> primary Project id`. */
export type ProjectFolds = ReadonlyMap<string, string>;

/** The git-derived pairs that hold now: both Projects exist and are active together or archived together. */
export const effectiveFolds = (projects: readonly Project[], raw: ProjectFolds): ProjectFolds => {
  const byId = new Map(projects.map(project => [project.id, project]));
  const effective = new Map<string, string>();
  for (const [linkedId, primaryId] of raw) {
    const linked = byId.get(linkedId);
    const primary = byId.get(primaryId);
    if (
      linked !== undefined &&
      primary !== undefined &&
      (linked.archivedAt === null) === (primary.archivedAt === null)
    ) {
      effective.set(linkedId, primaryId);
    }
  }
  return effective;
};

/** The Project that speaks for `projectId`: its primary when it is folded, itself otherwise. */
export const foldTarget = (folds: ProjectFolds, projectId: string): string => folds.get(projectId) ?? projectId;

/** The Projects folded into `primaryId` (not including it), in stable order. */
export const foldedMembers = (folds: ProjectFolds, primaryId: string): readonly string[] =>
  [...folds]
    .filter(([, primary]) => primary === primaryId)
    .map(([linked]) => linked)
    .toSorted();

/** `projectId` and every Project folded into it: what one action on the group covers. */
export const groupProjectIds = (folds: ProjectFolds, projectId: string): readonly string[] => [
  projectId,
  ...foldedMembers(folds, projectId),
];
