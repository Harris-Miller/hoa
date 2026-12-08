/** Test builders for Projects as the Hub store holds them. */
import type { Project } from './projectResolution.ts';

let counter = 0;

/** A directory Project at `cwd` (named after it unless `name` is given), with a fresh id unless `id` is given. */
export const directoryProject = (
  cwd: string,
  overrides: Partial<Omit<Project, 'cwd' | 'kind' | 'workspaceFile'>> = {},
): Project => {
  counter += 1;
  return {
    additionalDirectories: [],
    archivedAt: null,
    createdAt: 0,
    cwd,
    id: `project-${String(counter)}`,
    kind: 'directory',
    name:
      cwd
        .replace(/[/\\]+$/u, '')
        .split(/[/\\]/u)
        .pop() ?? cwd,
    ordinal: counter,
    pinnedAt: null,
    workspaceFile: null,
    ...overrides,
  };
};

/** A Workspace project of `workspaceFile` (named after it, without its extension, unless `name` is given). */
export const workspaceProject = (
  workspaceFile: string,
  overrides: Partial<Omit<Project, 'cwd' | 'kind' | 'workspaceFile'>> = {},
): Project => {
  counter += 1;
  return {
    additionalDirectories: [],
    archivedAt: null,
    createdAt: 0,
    cwd: null,
    id: `project-${String(counter)}`,
    kind: 'workspace',
    name: (workspaceFile.split(/[/\\]/u).pop() ?? workspaceFile).replace(/\.code-workspace$/iu, ''),
    ordinal: counter,
    pinnedAt: null,
    workspaceFile,
    ...overrides,
  };
};
