/**
 * Pure path rules for Projects: shared by the hub store (storing them) and the clients (comparing against them). Imports
 * nothing, so the hub bundles it alone (the package index pulls in `jsonc-parser`'s UMD build, which does not bundle).
 */

export const WORKSPACE_FILE_EXTENSION = '.code-workspace';

/** True for a path that names a Workspace file (by extension, case-insensitive). */
export const isWorkspaceFilePath = (path: string): boolean => path.toLowerCase().endsWith(WORKSPACE_FILE_EXTENSION);

/** Paths compare exact after trailing-separator normalization; a bare root keeps its separator. */
export const normalizeProjectPath = (cwd: string): string => {
  const trimmed = cwd.replace(/[\\/]+$/u, '');
  if (trimmed.length === 0) return cwd.slice(0, 1) || cwd;
  // A Windows drive root ("C:\\") keeps its separator; "C:" alone means the drive's current directory.
  return /^[A-Za-z]:$/u.test(trimmed) ? `${trimmed}${cwd.charAt(trimmed.length)}` : trimmed;
};

/**
 * The default Project name: the last path segment (either separator); with `kind` `workspace` (default: by the path's
 * extension) a Workspace file also loses its extension.
 */
export const defaultProjectName = (
  path: string,
  kind: 'directory' | 'workspace' = isWorkspaceFilePath(path) ? 'workspace' : 'directory',
): string => {
  const last = normalizeProjectPath(path).split(/[\\/]/u).at(-1) ?? '';
  const base = last === '' ? path : last;
  return kind === 'workspace' && isWorkspaceFilePath(base) ? base.slice(0, -WORKSPACE_FILE_EXTENSION.length) : base;
};

/** POSIX root, UNC or Windows drive path. */
export const isAbsoluteProjectPath = (path: string): boolean =>
  path.startsWith('/') || path.startsWith('\\\\') || /^[A-Za-z]:[/\\]/u.test(path);

/**
 * A Project's default Additional directories as stored: absolute paths only, trailing separators normalized, the Project
 * itself dropped, duplicates removed, order kept.
 */
export const normalizeProjectDirectories = (project: string, directories: readonly string[]): readonly string[] => {
  const self = normalizeProjectPath(project);
  return [...new Set(directories.filter(isAbsoluteProjectPath).map(normalizeProjectPath))].filter(
    path => path !== self,
  );
};

/**
 * The canonical key of a set of Additional directories: independent of order and duplicates, `''` for none. Two
 * directory Projects are the same Project when their cwd and this key are equal.
 */
export const projectDirectoriesKey = (directories: readonly string[]): string =>
  directories.length === 0 ? '' : JSON.stringify([...new Set(directories)].sort());

/**
 * The primary checkout root a `git rev-parse --path-format=absolute --git-common-dir` answer names: its parent folder when
 * its last segment is `.git`; `undefined` for a bare repo, a submodule (`.git/modules/x`) or no answer. Shared by the hub's
 * Worktree consolidation and the clients, so both map a folder to the very same root. `like` is the path the question was
 * asked about: git prints `/` separators even on Windows, and the root takes the separators `like` uses.
 */
export const primaryCheckoutRootOf = (commonDir: string, like: string): string | undefined => {
  const dir = commonDir.trim().replaceAll('\\', '/').replace(/\/+$/u, '');
  if (!dir.endsWith('/.git')) return undefined;
  const parent = dir.slice(0, -'/.git'.length);
  const root = parent === '' || /^[A-Za-z]:$/u.test(parent) ? `${parent}/` : parent;
  const withSeparators = like.includes('\\') && !like.includes('/') ? root.replaceAll('/', '\\') : root;
  return normalizeProjectPath(withSeparators);
};

/** Where a directory sits in a git repository, as git itself reports it (symlinks resolved, so values compare across paths). */
export type GitCheckout = {
  /** The repository's shared git dir (`.git` of the primary checkout). */
  readonly commonDir: string;
  /** Segments of the directory below its worktree root; empty at the root. */
  readonly prefix: readonly string[];
  /** The worktree root the directory is in. */
  readonly topLevel: string;
};

/** `git` prints `/` separators even on Windows. */
const normalizeGitPath = (path: string): string => path.replaceAll('\\', '/').replace(/\/+$/u, '');

/** Parses `git rev-parse --path-format=absolute --git-common-dir --show-toplevel --show-prefix` stdout. */
export const parseGitCheckout = (stdout: string): GitCheckout | undefined => {
  const [commonDir, topLevel, prefix = ''] = stdout.split('\n').map(line => line.replace(/\r$/u, ''));
  if (commonDir === undefined || commonDir === '' || topLevel === undefined || topLevel === '') return undefined;
  return {
    commonDir: normalizeGitPath(commonDir),
    prefix: prefix.split('/').filter(segment => segment !== ''),
    topLevel: normalizeGitPath(topLevel),
  };
};

/**
 * The primary checkout root of the repo `like` is in, written the way `like` is: git prints real paths, so a folder
 * reached through a symlink (or another spelling) would otherwise look like a different folder from its own root. In the
 * primary checkout itself (git's top level is the root) the root is `like` minus the folder's own segments below it,
 * when `like` ends with exactly those segments; a linked worktree's primary checkout is elsewhere, so it is git's path.
 * `undefined` for a bare repo, a submodule or no answer.
 */
export const primaryCheckoutRootIn = (checkout: GitCheckout, like: string): string | undefined => {
  const gitRoot = primaryCheckoutRootOf(checkout.commonDir, like);
  if (gitRoot === undefined) return undefined;
  const inPrimary = checkout.topLevel === normalizeGitPath(gitRoot);
  if (!inPrimary) return gitRoot;
  const own = normalizeProjectPath(like);
  if (checkout.prefix.length === 0) return own;
  const segments = own.split(/[\\/]/u);
  const tail = segments.slice(-checkout.prefix.length);
  const sameTail =
    tail.length === checkout.prefix.length && tail.every((segment, index) => segment === checkout.prefix[index]);
  const rest = segments.slice(0, -checkout.prefix.length).join(own.includes('\\') && !own.includes('/') ? '\\' : '/');
  return sameTail && rest !== '' ? rest : gitRoot;
};
