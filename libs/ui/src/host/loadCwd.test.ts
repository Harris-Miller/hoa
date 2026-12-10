import { assert, describe, it } from '@effect/vitest';
import type { Layer } from 'effect';
import { Effect } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import type { FileSystem } from 'effect/FileSystem';
import * as PlatformError from 'effect/PlatformError';

import { fallbackFailureMessage, resolveLoadCwd } from './loadCwd.ts';
import type { Project } from './projectResolution.ts';

const project: Project = {
  additionalDirectories: [],
  archivedAt: null,
  createdAt: 0,
  cwd: '/repo/main',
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

const resolve = (stored: string, proj: Project | undefined, layer: Layer.Layer<FileSystem>) =>
  resolveLoadCwd(stored, proj, {}).pipe(Effect.provide(layer));

describe('resolveLoadCwd', () => {
  it.effect('keeps the stored cwd while it exists', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* resolve('/repo/wt', project, files(['/repo/wt'])), { _tag: 'Stored' });
    }),
  );

  it.effect('keeps the stored cwd when the host cannot tell (never guesses a fallback)', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* resolve('/repo/wt', project, files([], ['/repo/wt'])), { _tag: 'Stored' });
    }),
  );

  it.effect('a deleted worktree loads from the owning Project cwd', () =>
    Effect.gen(function* () {
      const used = yield* resolve('/repo/wt', project, files(['/repo/main']));
      assert.deepStrictEqual(used, { _tag: 'Fallback', cwd: '/repo/main', storedCwd: '/repo/wt' });
      assert.include(fallbackFailureMessage(used as Extract<typeof used, { _tag: 'Fallback' }>), '/repo/wt');
    }),
  );

  it.effect('a clear error when the Project folder is missing too, or the Project is gone', () =>
    Effect.gen(function* () {
      const noFolder = yield* resolve('/repo/wt', project, files([]));
      const noProject = yield* resolve('/repo/wt', undefined, files(['/repo/main']));
      assert.strictEqual(noFolder._tag, 'Unavailable');
      assert.strictEqual(noProject._tag, 'Unavailable');
      assert.include(noProject._tag === 'Unavailable' ? noProject.message : '', 'Project is gone');
    }),
  );
});
