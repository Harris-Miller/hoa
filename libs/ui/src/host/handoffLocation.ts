import { resolveSessionDirectories, sameDirectories } from './sessionDirectories.ts';
import type { SessionDirectories } from './sessionDirectories.ts';

/** The source session's own location, which a Handoff defaults the target to (the modal preview and the delivery agree). */
export type HandoffSourceLocation = {
  readonly additionalDirectories: readonly string[];
  readonly cwd: string;
  /** The source's list was edited by the user: the target inherits the marker. */
  readonly directoriesEdited?: true;
  readonly workspaceFile?: string;
};

/**
 * Resolve the Handoff source like Activate does ({@link resolveSessionDirectories}): the History row's cwd first, else the
 * live snapshot's; an edited record wins as a whole (an empty list and the Workspace file included). With no History row
 * the live Session alone is the source.
 */
export const resolveHandoffSource = (
  snapshotSession: (SessionDirectories & { readonly cwd?: string }) | undefined,
  historyEntry: (SessionDirectories & { readonly cwd: string }) | undefined,
): HandoffSourceLocation => {
  const directories = resolveSessionDirectories(snapshotSession, historyEntry);
  return {
    additionalDirectories: directories.additionalDirectories ?? [],
    cwd: historyEntry?.cwd ?? snapshotSession?.cwd ?? '',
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
