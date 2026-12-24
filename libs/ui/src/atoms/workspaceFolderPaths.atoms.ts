import { normalizeProjectDirectories } from '@lib/hoa-home';
import { normalizeSessionDirectories } from '@lib/orchestration/harness/sessionDirectories';
import type { SessionDirectories } from '@lib/orchestration/harness/sessionDirectories';
import { Atom } from 'effect/reactivity';

/** Absolute file-scheme Workspace folder paths (extension order). Empty = no folder. */
export const workspaceFolderPathsAtom = Atom.make<readonly string[]>([]).pipe(Atom.keepAlive);

/** The saved workspace's `.code-workspace` path; undefined for untitled, non-file and no workspace. */
export const workspaceFileAtom = Atom.make<string | undefined>(undefined).pipe(Atom.keepAlive);

/** Session cwd = first folder path, or undefined when none. */
export const sessionCwdAtom = Atom.make((get): string | undefined => get(workspaceFolderPathsAtom)[0]).pipe(
  Atom.keepAlive,
);

/**
 * What a new session in this workspace carries beyond its cwd: the window's other workspace folders (minus the cwd,
 * de-duplicated), and the workspace file. Never the Additional directories of any Project: VS Code selects its Project by
 * exact identity and a Project's defaults never leak into a window that does not have those folders.
 */
export const workspaceDirectoriesAtom = Atom.make((get): SessionDirectories => {
  const [cwd, ...otherFolders] = get(workspaceFolderPathsAtom);
  return normalizeSessionDirectories({
    additionalDirectories: cwd === undefined ? otherFolders : normalizeProjectDirectories(cwd, otherFolders),
    workspaceFile: get(workspaceFileAtom),
  });
}).pipe(Atom.keepAlive);
