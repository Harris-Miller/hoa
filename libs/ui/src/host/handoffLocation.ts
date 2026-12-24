import type { SessionStatus } from '@lib/orchestration/harness/acpSessionBootstrap';
import { resolveSessionDirectories, sameDirectories } from '@lib/orchestration/harness/sessionDirectories';
import type { SessionDirectories } from '@lib/orchestration/harness/sessionDirectories';

/** The source session's own location, which a Handoff defaults the target to (the modal preview and the delivery agree). */
export type HandoffSourceLocation = {
  readonly additionalDirectories: readonly string[];
  readonly cwd: string;
  /** The source's list was edited by the user: the target inherits the marker. */
  readonly directoriesEdited?: true;
  /** The Project the source's History row is stored under; absent when it has none. */
  readonly projectId?: string;
  readonly workspaceFile?: string;
};

/**
 * Resolve the Handoff source. An edited History record supplies the directories as a whole. An active source supplies
 * its running cwd, so a saved move takes effect for Handoff only after the source reopens.
 */
export const resolveHandoffSource = (
  snapshotSession: (SessionDirectories & { readonly cwd?: string; readonly status?: SessionStatus }) | undefined,
  historyEntry: (SessionDirectories & { readonly cwd: string; readonly projectId?: string | undefined }) | undefined,
): HandoffSourceLocation => {
  const directories = resolveSessionDirectories(snapshotSession, historyEntry);
  const liveCwd = snapshotSession?.status === 'active' ? snapshotSession.cwd : undefined;
  return {
    additionalDirectories: directories.additionalDirectories ?? [],
    cwd: liveCwd ?? historyEntry?.cwd ?? snapshotSession?.cwd ?? '',
    ...(historyEntry?.projectId === undefined ? {} : { projectId: historyEntry.projectId }),
    ...(directories.directoriesEdited === true ? { directoriesEdited: true as const } : {}),
    ...(directories.workspaceFile === undefined ? {} : { workspaceFile: directories.workspaceFile }),
  };
};

/**
 * The target's directories for a Handoff next to the source. `targetOnly` (absent keeps the source's) is edited only when
 * it differs from the source's as a set; the target always inherits the source's edited marker.
 */
export const handoffTargetDirectories = (
  source: HandoffSourceLocation,
  targetOnly: readonly string[] | undefined,
): { readonly additionalDirectories: readonly string[]; readonly directoriesEdited: boolean } => ({
  additionalDirectories: targetOnly ?? source.additionalDirectories,
  directoriesEdited:
    source.directoriesEdited === true ||
    (targetOnly !== undefined && !sameDirectories(targetOnly, source.additionalDirectories)),
});
