import { effectiveCwdOf } from './reopenCwd.ts';
import { resolveSessionDirectories, sameDirectories } from './sessionDirectories.ts';
import type { SessionDirectories } from './sessionDirectories.ts';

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
 * Resolve the Handoff source. Only the Session directories precedence is Activate's ({@link resolveSessionDirectories}:
 * an edited History record wins as a whole, an empty list and the Workspace file included). The cwd is Handoff's own:
 * the History row's first (its Reopen cwd when moved), else the live snapshot's (Activate reads the live cwd first). With no History row the live
 * Session alone is the source.
 */
export const resolveHandoffSource = (
  snapshotSession: (SessionDirectories & { readonly cwd?: string }) | undefined,
  historyEntry:
    | (SessionDirectories & {
        readonly cwd: string;
        readonly projectId?: string | undefined;
        readonly reopenCwd?: string | undefined;
      })
    | undefined,
): HandoffSourceLocation => {
  const directories = resolveSessionDirectories(snapshotSession, historyEntry);
  return {
    additionalDirectories: directories.additionalDirectories ?? [],
    cwd: historyEntry === undefined ? (snapshotSession?.cwd ?? '') : effectiveCwdOf(historyEntry),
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
