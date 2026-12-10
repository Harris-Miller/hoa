import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';

import { fakeGit } from './fakeGit.testing.ts';
import { gitCheckoutOf, inferProjectByWorktree, inferProjectOrWorktree, parseGitCheckout } from './gitWorktree.ts';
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

const COMMON = '/repo/main/.git';
/** The primary checkout `/repo/main`, a linked worktree `/repo/wt`, and a sibling repo. */
const REPO = {
  '/repo/main': { commonDir: COMMON, topLevel: '/repo/main' },
  '/repo/main/pkg/a': { commonDir: COMMON, prefix: 'pkg/a/', topLevel: '/repo/main' },
  '/repo/wt': { commonDir: COMMON, topLevel: '/repo/wt' },
  '/repo/wt/pkg/a': { commonDir: COMMON, prefix: 'pkg/a/', topLevel: '/repo/wt' },
  '/repo/wt/pkg/b': { commonDir: COMMON, prefix: 'pkg/b/', topLevel: '/repo/wt' },
  '/other': { commonDir: '/other/.git', topLevel: '/other' },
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
      assert.strictEqual(yield* owner([project('p', '/repo/main'), project('q', '/other')], '/repo/wt'), 'p');
    }),
  );

  it.effect('a repo with no Project, or a non-repo cwd, resolves to none', () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* owner([project('q', '/other')], '/repo/wt'));
      assert.isUndefined(yield* owner([project('p', '/repo/main')], '/not/a/repo'));
    }),
  );

  it.effect('the primary checkout itself is not folded (that is not a worktree)', () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* owner([project('p', '/repo/main/pkg/a')], '/repo/main'));
    }),
  );

  it.effect('prefers the primary checkout over a Project in another worktree', () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* owner([project('a-wt', '/repo/wt'), project('z-main', '/repo/main')], '/repo/wt/pkg/b'),
        'z-main',
      );
    }),
  );

  it.effect(
    'monorepo: the deepest Project containing the session folder wins; a sibling subfolder Project never does',
    () =>
      Effect.gen(function* () {
        const projects = [project('root', '/repo/main'), project('a', '/repo/main/pkg/a')];
        assert.strictEqual(yield* owner(projects, '/repo/wt/pkg/a'), 'a');
        assert.strictEqual(yield* owner(projects, '/repo/wt/pkg/b'), 'root');
        assert.isUndefined(yield* owner([project('a', '/repo/main/pkg/a')], '/repo/wt/pkg/b'));
      }),
  );

  it.effect('same repo and depth: matching Additional directories, then none, then the lowest id', () =>
    Effect.gen(function* () {
      const projects = [
        project('c', '/repo/main'),
        project('b', '/repo/main', ['/lib']),
        project('a', '/repo/main', ['/other-lib']),
      ];
      assert.strictEqual(yield* owner(projects, '/repo/wt', {}, ['/lib']), 'b');
      assert.strictEqual(yield* owner(projects, '/repo/wt', {}, []), 'c');
      assert.strictEqual(yield* owner(projects.slice(1), '/repo/wt', {}, ['/zzz']), 'a');
    }),
  );

  it.effect('windowOnly ignores Projects with Additional directories; a Workspace project never matches', () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* owner([project('b', '/repo/main', ['/lib'])], '/repo/wt', { windowOnly: true }));
      const workspace: Project = {
        ...project('w', '/repo/main'),
        cwd: null,
        kind: 'workspace',
        workspaceFile: '/x.code-workspace',
      };
      assert.isUndefined(yield* owner([workspace], '/repo/wt'));
    }),
  );

  it.effect('without git it resolves to none and never fails', () =>
    Effect.gen(function* () {
      const found = yield* inferProjectByWorktree([project('p', '/repo/main')], { cwd: '/repo/wt' }).pipe(
        Effect.provide(fakeGit({ '/repo/wt': 'missing' })),
      );
      assert.isUndefined(found);
    }),
  );

  it.effect('runs no git for the Projects when the cwd is not a linked worktree', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* inferProjectByWorktree([project('p', '/repo/main')], { cwd: '/not/a/repo' }).pipe(
        Effect.provide(fakeGit(REPO, calls)),
      );
      assert.deepStrictEqual(calls, ['/not/a/repo']);
    }),
  );
});

describe('inferProjectOrWorktree', () => {
  it.effect('an exact-cwd Project wins and git is never asked; `exact` never folds', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const layer = fakeGit(REPO, calls);
      const direct = yield* inferProjectOrWorktree([project('p', '/repo/main'), project('w', '/repo/wt')], {
        cwd: '/repo/wt',
      }).pipe(Effect.provide(layer));
      assert.strictEqual(direct?.id, 'w');
      const exact = yield* inferProjectOrWorktree(
        [project('p', '/repo/main')],
        { cwd: '/repo/wt' },
        { exact: true },
      ).pipe(Effect.provide(layer));
      assert.isUndefined(exact);
      assert.deepStrictEqual(calls, []);
    }),
  );
});
