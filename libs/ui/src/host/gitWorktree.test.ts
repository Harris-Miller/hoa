import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';

import { fakeGit } from './fakeGit.testing.ts';
import {
  gitCheckoutOf,
  inferProjectByWorktree,
  inferProjectOrWorktree,
  parseGitCheckout,
  parseWorktreeList,
} from './gitWorktree.ts';
import type { Project } from './projectResolution.ts';

const project = (id: string, cwd: string, additionalDirectories: readonly string[] = []): Project => ({
  additionalDirectories,
  archivedAt: null,
  createdAt: 0,
  cwd,
  id,
  kind: 'directory',
  name: id,
  ordinal: 0,
  pinnedAt: null,
  workspaceFile: null,
});

const MAIN = resolve('/repo', 'main');
const WT = resolve('/repo', 'wt');
const MAIN_A = join(MAIN, 'pkg', 'a');
const WT_A = join(WT, 'pkg', 'a');
const WT_B = join(WT, 'pkg', 'b');
const OTHER = resolve('/other');
const NOT_A_REPO = resolve('/not', 'a', 'repo');
const LIB = resolve('/lib');
const COMMON = join(MAIN, '.git');
/** The primary checkout, a linked worktree of it, and a sibling repo. */
const REPO = {
  [MAIN]: { commonDir: COMMON, topLevel: MAIN },
  [MAIN_A]: { commonDir: COMMON, prefix: 'pkg/a/', topLevel: MAIN },
  [WT]: { commonDir: COMMON, topLevel: WT },
  [WT_A]: { commonDir: COMMON, prefix: 'pkg/a/', topLevel: WT },
  [WT_B]: { commonDir: COMMON, prefix: 'pkg/b/', topLevel: WT },
  [OTHER]: { commonDir: join(OTHER, '.git'), topLevel: OTHER },
} as const;

describe('parseGitCheckout', () => {
  it('reads the three lines and normalizes Windows paths and an empty prefix', () => {
    assert.deepStrictEqual(parseGitCheckout('C:/Repo/.git\nC:/Repo\n\n'), {
      commonDir: 'c:/repo/.git',
      prefix: [],
      topLevel: 'c:/repo',
    });
    assert.deepStrictEqual(parseGitCheckout('/r/.git\r\n/r/wt\r\na/b/\r\n')?.prefix, ['a', 'b']);
  });

  it('is undefined without a top level (bare repo or inside .git)', () => {
    assert.isUndefined(parseGitCheckout('/r/.git\n\n\n'));
    assert.isUndefined(parseGitCheckout(''));
  });
});

describe('parseWorktreeList', () => {
  it('reads each block, flags prunable ones and normalizes Windows paths', () => {
    const out =
      'worktree C:/Repo\nHEAD a\nbranch refs/heads/main\n\nworktree /r/wt\nHEAD b\ndetached\nprunable gitdir file points to non-existent location\n';
    assert.deepStrictEqual(parseWorktreeList(out), [
      { path: 'c:/repo', prunable: false },
      { path: '/r/wt', prunable: true },
    ]);
    assert.deepStrictEqual(parseWorktreeList(''), []);
  });
});

describe('gitCheckoutOf', () => {
  it.effect('has no answer (never fails) when git is missing or the directory is not a repo', () =>
    Effect.gen(function* () {
      const missing = yield* gitCheckoutOf('/x').pipe(Effect.provide(fakeGit({ '/x': 'missing' })));
      const none = yield* gitCheckoutOf('/y').pipe(Effect.provide(fakeGit({})));
      assert.isUndefined(missing);
      assert.isUndefined(none);
    }),
  );
});

describe('inferProjectByWorktree', () => {
  const owner = (
    projects: readonly Project[],
    cwd: string,
    options: Parameters<typeof inferProjectByWorktree>[2] = {},
    additionalDirectories?: readonly string[],
  ) =>
    inferProjectByWorktree(projects, { additionalDirectories, cwd }, options).pipe(
      Effect.map(found => found?.id),
      Effect.provide(fakeGit(REPO)),
    );

  it.effect('a linked worktree belongs to the Project of the primary checkout', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* owner([project('p', MAIN), project('q', OTHER)], WT), 'p');
    }),
  );

  it.effect('a repo with no Project, or a non-repo cwd, resolves to none', () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* owner([project('q', OTHER)], WT));
      assert.isUndefined(yield* owner([project('p', MAIN)], NOT_A_REPO));
    }),
  );

  it.effect('the primary checkout itself is not folded (that is not a worktree)', () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* owner([project('p', MAIN_A)], MAIN));
    }),
  );

  it.effect('prefers the primary checkout over a Project in another worktree', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* owner([project('a-wt', WT), project('z-main', MAIN)], WT_B), 'z-main');
    }),
  );

  it.effect(
    'monorepo: the deepest Project containing the session folder wins; a sibling subfolder Project never does',
    () =>
      Effect.gen(function* () {
        const projects = [project('root', MAIN), project('a', MAIN_A)];
        assert.strictEqual(yield* owner(projects, WT_A), 'a');
        assert.strictEqual(yield* owner(projects, WT_B), 'root');
        assert.isUndefined(yield* owner([project('a', MAIN_A)], WT_B));
      }),
  );

  it.effect('same repo and depth: matching Additional directories, then none, then the lowest id', () =>
    Effect.gen(function* () {
      const projects = [project('c', MAIN), project('b', MAIN, [LIB]), project('a', MAIN, [join(LIB, 'other')])];
      assert.strictEqual(yield* owner(projects, WT, {}, [LIB]), 'b');
      assert.strictEqual(yield* owner(projects, WT, {}, []), 'c');
      assert.strictEqual(yield* owner(projects.slice(1), WT, {}, [resolve('/zzz')]), 'a');
    }),
  );

  it.effect('windowOnly ignores Projects with Additional directories; a Workspace project never matches', () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* owner([project('b', MAIN, [LIB])], WT, { windowOnly: true }));
      const workspace: Project = {
        ...project('w', MAIN),
        cwd: null,
        kind: 'workspace',
        workspaceFile: '/x.code-workspace',
      };
      assert.isUndefined(yield* owner([workspace], WT));
    }),
  );

  it.effect('without git it resolves to none and never fails', () =>
    Effect.gen(function* () {
      const found = yield* inferProjectByWorktree([project('p', MAIN)], { cwd: WT }).pipe(
        Effect.provide(fakeGit({ WT: 'missing' })),
      );
      assert.isUndefined(found);
    }),
  );

  it.effect('runs no git for the Projects when the cwd is not a linked worktree', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* inferProjectByWorktree([project('p', MAIN)], { cwd: NOT_A_REPO }).pipe(
        Effect.provide(fakeGit(REPO, calls)),
      );
      assert.deepStrictEqual(calls, [NOT_A_REPO]);
    }),
  );
});

describe('inferProjectOrWorktree', () => {
  it.effect('an exact-cwd Project wins and git is never asked', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const direct = yield* inferProjectOrWorktree([project('p', MAIN), project('w', WT)], { cwd: WT }).pipe(
        Effect.provide(fakeGit(REPO, calls)),
      );
      assert.strictEqual(direct?.id, 'w');
      assert.deepStrictEqual(calls, []);
    }),
  );

  it.effect(
    '`exact` still folds a chosen worktree into its repo Project, but only one with the same Additional directories',
    () =>
      Effect.gen(function* () {
        const layer = fakeGit(REPO);
        const plain = yield* inferProjectOrWorktree([project('p', MAIN)], { cwd: WT }, { exact: true }).pipe(
          Effect.provide(layer),
        );
        assert.strictEqual(plain?.id, 'p');
        const different = yield* inferProjectOrWorktree([project('p', MAIN, [LIB])], { cwd: WT }, { exact: true }).pipe(
          Effect.provide(layer),
        );
        assert.isUndefined(different);
        const same = yield* inferProjectOrWorktree(
          [project('p', MAIN), project('q', MAIN, [LIB])],
          { additionalDirectories: [LIB], cwd: WT },
          { exact: true },
        ).pipe(Effect.provide(layer));
        assert.strictEqual(same?.id, 'q');
      }),
  );
});
