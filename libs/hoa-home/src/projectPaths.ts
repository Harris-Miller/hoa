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
