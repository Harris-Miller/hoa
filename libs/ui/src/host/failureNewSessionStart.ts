import type { ProjectFolds } from './projectFolds.ts';
import { projectOfRecord } from './projectResolution.ts';
import type { Project } from './projectResolution.ts';

/** Where "New Session" on a failure row starts: the Project (resolved fresh), or the exact cwd (+ the Project it belongs to). */
export type FailureNewSessionStart =
  | { readonly cwd: string; readonly projectId?: string; readonly project?: never }
  | { readonly cwd?: never; readonly project: string };

/**
 * A session's own Project starts the new one. A Project folded into its repo's primary is hidden from the pickers, so it
 * keeps the session's cwd (the worktree it ran in, never swapped for the primary's) and names the folded Project, which
 * the launcher shows as its primary's selected pill. A session with no Project starts by cwd alone.
 */
export const failureNewSessionStart = (
  projects: readonly Project[],
  folds: ProjectFolds,
  session: { readonly cwd: string; readonly projectId?: string | undefined },
): FailureNewSessionStart => {
  const project = projectOfRecord(projects, session);
  if (project === undefined) return { cwd: session.cwd };
  return folds.has(project.id) ? { cwd: session.cwd, projectId: project.id } : { project: project.id };
};
