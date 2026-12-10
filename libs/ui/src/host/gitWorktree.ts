/**
 * Git worktree ownership: which Project a session created in a linked git worktree belongs to. A linked worktree shares
 * its repository's git common dir with the primary checkout, so that (never path strings) says which Projects are the
 * same repo. Git is a soft prerequisite: a missing or old git (`--path-format` needs 2.31), a spawn the host refuses, a
 * directory that is gone or not a repo, or a timeout all read as "no answer", never a failure.
 *
 * Tie-break among Projects of the same repo (also decides the cwd the missing-directory load fallback uses):
 * 1. a Project in the primary checkout beats one in another linked worktree;
 * 2. the deepest Project whose folder inside the repo contains the session's folder (monorepo subfolders: a worktree
 *    session in `pkg/a` prefers the Project at `pkg/a` over the one at the repo root);
 * 3. the Project whose Additional directories equal the session's, then one with none;
 * 4. the lowest Project id (deterministic).
 */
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

/** `git` prints `/` separators even on Windows; compare case-insensitively on a drive path. */
const normalizeGitPath = (path: string): string => {
  const normalized = path.replaceAll('\\', '/').replace(/\/+$/u, '');
  return /^[a-z]:/iu.test(normalized) ? normalized.toLowerCase() : normalized;
};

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

/** A linked worktree has its own top level apart from the repository's primary checkout. */
const isPrimary = (checkout: GitCheckout): boolean =>
  checkout.commonDir.endsWith('/.git') && checkout.commonDir.slice(0, -'/.git'.length) === checkout.topLevel;

type Candidate = { readonly checkout: GitCheckout; readonly project: Project };

const sameSet = (left: readonly string[], right: readonly string[]): boolean =>
  [...new Set(left)].toSorted().join('\n') === [...new Set(right)].toSorted().join('\n');

const contains = (outer: readonly string[], inner: readonly string[]): boolean =>
  outer.length <= inner.length && outer.every((segment, index) => segment === inner[index]);

/** The tie-break (see the module doc) over Projects already known to be in the session's repo. */
export const pickWorktreeOwner = (
  session: GitCheckout,
  candidates: readonly Candidate[],
  record: { readonly additionalDirectories?: readonly string[] | undefined },
  options: { readonly exact?: boolean; readonly windowOnly?: boolean } = {},
): Project | undefined => {
  const wanted = record.additionalDirectories ?? [];
  const ranked = candidates
    .filter(
      ({ checkout, project }) =>
        checkout.commonDir === session.commonDir &&
        contains(checkout.prefix, session.prefix) &&
        (options.windowOnly !== true || project.additionalDirectories.length === 0) &&
        (options.exact !== true || sameSet(project.additionalDirectories, wanted)),
    )
    .toSorted(
      (left, right) =>
        Number(isPrimary(right.checkout)) - Number(isPrimary(left.checkout)) ||
        right.checkout.prefix.length - left.checkout.prefix.length ||
        Number(sameSet(right.project.additionalDirectories, wanted)) -
          Number(sameSet(left.project.additionalDirectories, wanted)) ||
        left.project.additionalDirectories.length - right.project.additionalDirectories.length ||
        (left.project.id < right.project.id ? -1 : left.project.id > right.project.id ? 1 : 0),
    );
  return ranked[0]?.project;
};

/**
 * The directory Project whose repo `record.cwd` is a linked worktree of, per the tie-break above; `undefined` when the
 * cwd is not in a linked worktree, git has no answer, or no Project is in that repo. Workspace projects never match: only
 * their Workspace file names them. Does not run git for the Projects unless the cwd is in a linked worktree.
 */
export const inferProjectByWorktree = Effect.fn('inferProjectByWorktree')(function* (
  projects: readonly Project[],
  record: { readonly additionalDirectories?: readonly string[] | undefined; readonly cwd: string },
  options: { readonly exact?: boolean; readonly windowOnly?: boolean } = {},
) {
  const directories = projects.filter(project => project.kind === 'directory' && project.cwd !== null);
  if (directories.length === 0) return undefined;
  const session = yield* gitCheckoutOf(record.cwd);
  if (session === undefined || isPrimary(session)) return undefined;
  const checkouts = yield* Effect.forEach(
    directories,
    project => gitCheckoutOf(project.cwd ?? '').pipe(Effect.map(checkout => ({ checkout, project }))),
    { concurrency: 4 },
  );
  return pickWorktreeOwner(
    session,
    checkouts.flatMap(({ checkout, project }) => (checkout === undefined ? [] : [{ checkout, project }])),
    record,
    options,
  );
});

/**
 * {@link inferProject}, then (only when it finds nothing) {@link inferProjectByWorktree}: an explicit or exact-path match
 * always wins, so worktree folding never changes a session that already had an owner. `exact` (a session started in a
 * chosen directory) still folds a linked worktree into its repo's Project, but only a Project with the very same
 * Additional directories: a different set of directories is not that Project.
 */
export const inferProjectOrWorktree = (
  projects: readonly Project[],
  record: Parameters<typeof inferProject>[1],
  options: { readonly exact?: boolean; readonly windowOnly?: boolean } = {},
) => {
  const direct = inferProject(projects, record, options);
  return direct === undefined ? inferProjectByWorktree(projects, record, options) : Effect.succeed(direct);
};

/** A worktree git lists for a repository; `prunable` = git found its directory gone. */
export type ListedWorktree = { readonly path: string; readonly prunable: boolean };

/** Parses `git worktree list --porcelain` stdout (blank-line separated blocks; `prunable` needs git 2.31+). */
export const parseWorktreeList = (stdout: string): readonly ListedWorktree[] =>
  stdout.split(/\r?\n\r?\n/u).flatMap(block => {
    const lines = block.split(/\r?\n/u);
    const path = lines.find(line => line.startsWith('worktree '))?.slice('worktree '.length);
    return path === undefined || path === ''
      ? []
      : [
          {
            path: normalizeGitPath(path),
            prunable: lines.some(line => line === 'prunable' || line.startsWith('prunable ')),
          },
        ];
  });

/** The worktrees git lists for the repository `cwd` is in, or `undefined` when git cannot say (never fails). */
export const gitWorktreesOf = (
  cwd: string,
): Effect.Effect<readonly ListedWorktree[] | undefined, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const command = ChildProcess.make('git', ['worktree', 'list', '--porcelain'], {
      cwd,
      extendEnv: true,
      stderr: 'ignore',
    });
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(command);
        const [chunks, exitCode] = yield* Effect.all(
          [handle.stdout.pipe(Stream.decodeText(), Stream.runCollect), handle.exitCode],
          { concurrency: 2 },
        );
        return exitCode === 0 ? parseWorktreeList([...chunks].join('')) : undefined;
      }),
    );
  }).pipe(
    Effect.timeoutOption(GIT_TIMEOUT),
    Effect.map(option => (option._tag === 'Some' ? option.value : undefined)),
    Effect.catchCause(() => Effect.succeed(undefined)),
  );

/** Whether `path` is (inside) a worktree in `listed` that git reports prunable, i.e. its directory is gone. */
export const isPrunableWorktreePath = (listed: readonly ListedWorktree[], path: string): boolean => {
  const target = normalizeGitPath(path);
  return listed.some(entry => entry.prunable && (target === entry.path || target.startsWith(`${entry.path}/`)));
};
