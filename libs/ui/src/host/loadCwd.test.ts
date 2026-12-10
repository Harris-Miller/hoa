import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { PathState } from '@lib/context-services';
import type { PathStateValue } from '@lib/context-services';
import { Effect, Layer } from 'effect';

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

/** What the host says per path; a path not listed is `absent`. */
const states = (known: Readonly<Record<string, PathStateValue>>) =>
  Layer.succeed(PathState, { stateOf: path => Effect.succeed(known[path] ?? 'absent') });

const load = (stored: string, proj: Project | undefined, known: Readonly<Record<string, PathStateValue>>) =>
  resolveLoadCwd(stored, proj, {}).pipe(Effect.provide(states(known)));

describe('resolveLoadCwd', () => {
  it.effect('keeps the stored cwd while it exists', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* load(WT, project, { [WT]: 'present' }), { _tag: 'Stored' });
    }),
  );

  it.effect('a deleted worktree loads from the owning Project cwd', () =>
    Effect.gen(function* () {
      const used = yield* load(WT, project, { [MAIN]: 'present' });
      assert.deepStrictEqual(used, { _tag: 'Fallback', cwd: MAIN, storedCwd: WT });
      assert.include(fallbackFailureMessage(used as Extract<typeof used, { _tag: 'Fallback' }>), WT);
    }),
  );

  it.effect('a clear error when the Project folder is missing too, or the Project is gone', () =>
    Effect.gen(function* () {
      const noFolder = yield* load(WT, project, {});
      const noProject = yield* load(WT, undefined, { [MAIN]: 'present' });
      assert.strictEqual(noFolder._tag, 'Unavailable');
      assert.strictEqual(noProject._tag, 'Unavailable');
      assert.include(noProject._tag === 'Unavailable' ? noProject.message : '', 'Project is gone');
    }),
  );

  describe('a path the host cannot check (Tauri outside $HOME) is never read as missing', () => {
    it.effect('an inaccessible stored cwd keeps the stored cwd, with or without a Project', () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* load(WT, project, { [WT]: 'inaccessible', [MAIN]: 'present' }), {
          _tag: 'Stored',
        });
        assert.deepStrictEqual(yield* load(WT, undefined, { [WT]: 'inaccessible' }), { _tag: 'Stored' });
      }),
    );

    it.effect('a removed worktree outside the scope still falls back, as the host says it is absent', () =>
      Effect.gen(function* () {
        const used = yield* load(WT, project, { [WT]: 'absent', [MAIN]: 'inaccessible' });
        assert.deepStrictEqual(used, { _tag: 'Fallback', cwd: MAIN, storedCwd: WT });
      }),
    );

    it.effect('an absent stored cwd with an inaccessible Project folder is tried, not refused', () =>
      Effect.gen(function* () {
        const used = yield* load(WT, project, { [MAIN]: 'inaccessible' });
        assert.deepStrictEqual(used, { _tag: 'Fallback', cwd: MAIN, storedCwd: WT });
      }),
    );
  });
});
