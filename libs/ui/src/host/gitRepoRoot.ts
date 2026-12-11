/**
 * The git repo root of a folder: which Project a folder inside a git repo belongs to. A folder in a repo (a linked
 * worktree, a subfolder of either, the primary checkout itself) belongs to the Project at the repo's **primary checkout
 * root**; the session keeps the folder it was given as its cwd. A linked worktree shares its repository's git common dir
 * with the primary checkout, so that (never path strings) says where the primary checkout is. Git is a soft
 * prerequisite: a missing or old git (`--path-format` needs 2.31), a spawn the host refuses, a directory that is gone or
 * not a repo, a bare repo, a submodule (its common dir is not a `.git` folder) or a timeout all read as "no answer",
 * never a failure, and the folder then maps to nothing (today's behavior).
 */
import { primaryCheckoutRootOf } from '@lib/hoa-home/projectPaths';
import { Duration, Effect, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import { inferProject } from './projectResolution.ts';
import type { Project } from './projectResolution.ts';

/** Where a directory sits in a git repository, as git itself reports it (symlinks resolved, so values compare across paths). */
export type GitCheckout = {
  /** The repository's shared git dir (`.git` of the primary checkout). */
  readonly commonDir: string;
  /** Segments of the directory below its worktree root; empty at the root. */
  readonly prefix: readonly string[];
  /** The worktree root the directory is in. */
  readonly topLevel: string;
};

const GIT_TIMEOUT = Duration.seconds(5);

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

/** The checkout `cwd` is in, or `undefined` when git cannot say (never fails). */
export const gitCheckoutOf = (
  cwd: string,
): Effect.Effect<GitCheckout | undefined, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const command = ChildProcess.make(
      'git',
      ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel', '--show-prefix'],
      { cwd, extendEnv: true, stderr: 'ignore' },
    );
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(command);
        const [chunks, exitCode] = yield* Effect.all(
          [handle.stdout.pipe(Stream.decodeText(), Stream.runCollect), handle.exitCode],
          { concurrency: 2 },
        );
        return exitCode === 0 ? parseGitCheckout([...chunks].join('')) : undefined;
      }),
    );
  }).pipe(
    Effect.timeoutOption(GIT_TIMEOUT),
    Effect.map(option => (option._tag === 'Some' ? option.value : undefined)),
    Effect.catchCause(() => Effect.succeed(undefined)),
  );

/**
 * The primary checkout root of the repo `path` is in (a linked worktree maps to the checkout it was added from), or
 * `undefined` when `path` is not in a repo with a primary checkout, or git cannot say. Never fails. The root uses the
 * separators of `path` (git prints `/` on Windows).
 */
export const primaryRootOf = (
  path: string,
): Effect.Effect<string | undefined, never, ChildProcessSpawner.ChildProcessSpawner> =>
  gitCheckoutOf(path).pipe(
    Effect.map(checkout => (checkout === undefined ? undefined : primaryCheckoutRootOf(checkout.commonDir, path))),
  );

/** The folder a directory Project for `path` is keyed by: its repo's primary checkout root, else `path` itself. */
export const projectFolderOf = (path: string): Effect.Effect<string, never, ChildProcessSpawner.ChildProcessSpawner> =>
  primaryRootOf(path).pipe(Effect.map(root => root ?? path));

/**
 * {@link inferProject} on the folder the record's cwd maps to (see {@link projectFolderOf}): the directory Project at the
 * repo root with the very same Additional directories (Additional directories are never mapped). A Workspace-file record
 * keeps matching its Workspace project first, and does not run git. Without a git mapping the cwd itself is matched, as
 * before. Reports whether git mapped the folder so a caller can create the root Project when none matches.
 */
export const inferProjectInRepo = Effect.fn('inferProjectInRepo')(function* (
  projects: readonly Project[],
  record: Parameters<typeof inferProject>[1],
  options: { readonly exact?: boolean; readonly windowOnly?: boolean } = {},
) {
  if (record.workspaceFile !== undefined) {
    const workspace = inferProject(projects, record, options);
    if (workspace?.kind === 'workspace') return { folder: record.cwd, mapped: false, project: workspace };
  }
  const root = yield* primaryRootOf(record.cwd);
  const mapped = root !== undefined;
  // A mapped folder only ever matches the root Project with these very Additional directories (they are never mapped): a
  // Project with other directories is a different Project, and attaching it would put the session under the wrong one.
  const project = inferProject(
    projects,
    { ...record, cwd: root ?? record.cwd },
    mapped ? { ...options, exact: true } : options,
  );
  return { folder: root ?? record.cwd, mapped, project };
});
