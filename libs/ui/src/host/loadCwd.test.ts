import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import type { FileSystem } from 'effect/FileSystem';
import * as PlatformError from 'effect/PlatformError';
import type { ChildProcessSpawner } from 'effect/process';

import { fakeGit } from './fakeGit.testing.ts';
import { fallbackFailureMessage, resolveLoadCwd } from './loadCwd.ts';
import type { Project } from './projectResolution.ts';

const MAIN = resolve('/repo', 'main');
const WT = resolve('/repo', 'wt');

const project: Project = {
  additionalDirectories: [],
  archivedAt: null,
  createdAt: 0,
  cwd: MAIN,
  id: 'p',
  kind: 'directory',
  name: 'p',
  ordinal: 0,
  pinnedAt: null,
  workspaceFile: null,
};

/** `present` paths exist, `refused` paths raise (a scope the host's filesystem will not answer), the rest do not exist. */
const files = (present: readonly string[], refused: readonly string[] = []) =>
  layerNoop({
    exists: path =>
      refused.includes(path)
        ? Effect.fail(PlatformError.systemError({ _tag: 'PermissionDenied', method: 'exists', module: 'FileSystem' }))
        : Effect.succeed(present.includes(path)),
  });

const load = (
  stored: string,
  proj: Project | undefined,
  layer: Layer.Layer<FileSystem>,
  git: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner> = fakeGit({}),
) => resolveLoadCwd(stored, proj, {}).pipe(Effect.provide(Layer.merge(layer, git)));

describe('resolveLoadCwd', () => {
  it.effect('keeps the stored cwd while it exists', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* load(WT, project, files([WT])), { _tag: 'Stored' });
    }),
  );

  it.effect('keeps the stored cwd when the host cannot tell (never guesses a fallback)', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* load(WT, project, files([], [WT])), { _tag: 'Stored' });
    }),
  );

  it.effect('a deleted worktree loads from the owning Project cwd', () =>
    Effect.gen(function* () {
      const used = yield* load(WT, project, files([MAIN]));
      assert.deepStrictEqual(used, { _tag: 'Fallback', cwd: MAIN, storedCwd: WT });
      assert.include(fallbackFailureMessage(used as Extract<typeof used, { _tag: 'Fallback' }>), WT);
    }),
  );

  it.effect('a clear error when the Project folder is missing too, or the Project is gone', () =>
    Effect.gen(function* () {
      const noFolder = yield* load(WT, project, files([]));
      const noProject = yield* load(WT, undefined, files([MAIN]));
      assert.strictEqual(noFolder._tag, 'Unavailable');
      assert.strictEqual(noProject._tag, 'Unavailable');
      assert.include(noProject._tag === 'Unavailable' ? noProject.message : '', 'Project is gone');
    }),
  );

  describe('when the host filesystem refuses the stored path (Tauri outside $HOME)', () => {
    const listing = (state: string) =>
      `worktree ${MAIN}\nHEAD abc\nbranch refs/heads/main\n\nworktree ${WT}\nHEAD def\n${state}\n`;
    const refused = files([], [WT, join(WT, 'pkg'), MAIN]);

    it.effect('git reporting the worktree prunable (gone) is a definite no: load from the Project folder', () =>
      Effect.gen(function* () {
        const used = yield* load(
          WT,
          project,
          refused,
          fakeGit({}, [], { [MAIN]: listing('prunable gitdir file points to non-existent location') }),
        );
        assert.deepStrictEqual(used, { _tag: 'Fallback', cwd: MAIN, storedCwd: WT });
      }),
    );

    it.effect('a subfolder of a prunable worktree is gone too', () =>
      Effect.gen(function* () {
        const used = yield* load(join(WT, 'pkg'), project, refused, fakeGit({}, [], { [MAIN]: listing('prunable') }));
        assert.strictEqual(used._tag, 'Fallback');
      }),
    );

    it.effect('a worktree git lists as present is inaccessible, not missing: keeps the stored cwd', () =>
      Effect.gen(function* () {
        const used = yield* load(WT, project, refused, fakeGit({}, [], { [MAIN]: listing('branch refs/heads/wt') }));
        assert.deepStrictEqual(used, { _tag: 'Stored' });
      }),
    );

    it.effect('git unavailable or silent keeps the stored cwd (never guesses)', () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* load(WT, project, refused, fakeGit({})), { _tag: 'Stored' });
        assert.deepStrictEqual(yield* load(WT, undefined, refused), { _tag: 'Stored' });
      }),
    );
  });
});
