import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';

import { fakeGit } from './fakeGit.testing.ts';
import { gitCheckoutOf, inferProjectInRepo, primaryRootOf, projectFolderOf } from './gitRepoRoot.ts';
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
const SUBMODULE = resolve('/sub');
const BARE = resolve('/bare.git');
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
  [SUBMODULE]: { commonDir: join(MAIN, '.git', 'modules', 'sub'), topLevel: SUBMODULE },
  [BARE]: { commonDir: BARE, topLevel: '' },
} as const;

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

describe('primaryRootOf / projectFolderOf', () => {
  const root = (path: string) => primaryRootOf(path).pipe(Effect.provide(fakeGit(REPO)));

  it.effect('maps the primary checkout, its subfolder, a linked worktree and its subfolder to the primary root', () =>
    Effect.gen(function* () {
      for (const path of [MAIN, MAIN_A, WT, WT_A, WT_B]) {
        assert.strictEqual(yield* root(path), MAIN);
      }
    }),
  );

  it.effect('maps nothing for a non-repo, a bare repo, a submodule or missing git, and the folder stays as given', () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* root(NOT_A_REPO));
      assert.isUndefined(yield* root(BARE));
      assert.isUndefined(yield* root(SUBMODULE));
      assert.isUndefined(yield* primaryRootOf('/x').pipe(Effect.provide(fakeGit({ '/x': 'missing' }))));
      assert.strictEqual(yield* projectFolderOf(SUBMODULE).pipe(Effect.provide(fakeGit(REPO))), SUBMODULE);
      assert.strictEqual(yield* projectFolderOf(WT_A).pipe(Effect.provide(fakeGit(REPO))), MAIN);
    }),
  );
});

describe('primaryRootOf through a symlink', () => {
  const LINK = resolve('/link/app');
  const answers = {
    [LINK]: { commonDir: join(MAIN, '.git'), topLevel: MAIN },
    [join(LINK, 'pkg', 'a')]: { commonDir: join(MAIN, '.git'), prefix: 'pkg/a/', topLevel: MAIN },
    [join(LINK, 'pkg', 'renamed')]: { commonDir: join(MAIN, '.git'), prefix: 'pkg/a/', topLevel: MAIN },
  } as const;
  const root = (path: string) => primaryRootOf(path).pipe(Effect.provide(fakeGit(answers)));

  it.effect('keeps the root in the spelling the folder was given in, in the primary checkout', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* root(LINK), LINK);
      assert.strictEqual(yield* root(join(LINK, 'pkg', 'a')), LINK);
    }),
  );

  it.effect("falls back to git's path when the folder's own segments do not match git's prefix", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* root(join(LINK, 'pkg', 'renamed')), MAIN);
    }),
  );
});

describe('inferProjectInRepo', () => {
  const found = (
    projects: readonly Project[],
    cwd: string,
    options: Parameters<typeof inferProjectInRepo>[2] = {},
    additionalDirectories?: readonly string[],
  ) =>
    inferProjectInRepo(projects, { additionalDirectories, cwd }, options).pipe(
      Effect.map(result => result.project?.id),
      Effect.provide(fakeGit(REPO)),
    );

  it.effect('a linked worktree, a worktree subfolder and a primary subfolder all resolve to the root Project', () =>
    Effect.gen(function* () {
      const projects = [project('p', MAIN), project('q', OTHER)];
      for (const cwd of [WT, WT_A, MAIN_A]) {
        assert.strictEqual(yield* found(projects, cwd), 'p');
      }
    }),
  );

  it.effect('a Project at a subfolder is not the repo Project, and no root Project resolves to none', () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* found([project('a', MAIN_A)], WT_A));
      assert.isUndefined(yield* found([project('q', OTHER)], WT));
    }),
  );

  it.effect('matches the root Project with the same Additional directories (exact), never mapping them', () =>
    Effect.gen(function* () {
      const projects = [project('c', MAIN), project('b', MAIN, [LIB])];
      assert.strictEqual(yield* found(projects, WT, { exact: true }, [LIB]), 'b');
      assert.strictEqual(yield* found(projects, WT, { exact: true }, []), 'c');
      assert.isUndefined(yield* found([project('b', MAIN, [LIB])], WT, { exact: true }, []));
    }),
  );

  it.effect('a mapped folder never falls back to a root Project with other Additional directories', () =>
    Effect.gen(function* () {
      const withLib = [project('b', MAIN, [LIB])];
      // Not exact, as a new session in a repo folder is asked: the root Project with other directories is another Project.
      assert.isUndefined(yield* found(withLib, WT, {}, []));
      assert.isUndefined(yield* found(withLib, WT_A, { windowOnly: true }, [OTHER]));
      assert.strictEqual(yield* found([project('c', MAIN), ...withLib], WT, {}, [LIB]), 'b');
      // Outside git the cwd itself is matched, with today's fallback.
      assert.strictEqual(yield* found([project('n', NOT_A_REPO, [LIB])], NOT_A_REPO, {}, []), 'n');
    }),
  );

  it.effect(
    "reports the mapped folder; a non-repo, bare repo, submodule and missing git keep today's exact match",
    () =>
      Effect.gen(function* () {
        const mapped = yield* inferProjectInRepo([], { cwd: WT_A }).pipe(Effect.provide(fakeGit(REPO)));
        assert.deepStrictEqual([mapped.mapped, mapped.folder], [true, MAIN]);
        assert.strictEqual(yield* found([project('s', SUBMODULE)], SUBMODULE), 's');
        assert.strictEqual(yield* found([project('b', BARE)], BARE), 'b');
        assert.strictEqual(yield* found([project('n', NOT_A_REPO)], NOT_A_REPO), 'n');
        const none = yield* inferProjectInRepo([project('p', MAIN)], { cwd: WT }).pipe(
          Effect.provide(fakeGit({ [WT]: 'missing' })),
        );
        assert.isFalse(none.mapped);
        assert.isUndefined(none.project);
      }),
  );

  it.effect('a Workspace project keeps matching by its Workspace file, without git', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const file = resolve('/x.code-workspace');
      const workspace: Project = { ...project('w', MAIN), cwd: null, kind: 'workspace', workspaceFile: file };
      const result = yield* inferProjectInRepo([workspace], { cwd: WT, workspaceFile: file }).pipe(
        Effect.provide(fakeGit(REPO, calls)),
      );
      assert.strictEqual(result.project?.id, 'w');
      assert.deepStrictEqual(calls, []);
    }),
  );
});
