/** Add Project and Handoff's add-destination key a directory Project by its git repo's primary checkout root. */
import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';

import { fakeGit } from '../host/fakeGit.testing.ts';
import { hubStore } from '../host/hubStore.ts';
import { freshRegistry } from './fakeAgent.testing.ts';
import { seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { createProjectInApp, ensureProjectForPath } from './projects.atoms.ts';

const MAIN = resolve('/repo', 'main');
const WT_PKG = join(resolve('/repo', 'wt'), 'pkg', 'a');
const LIB = resolve('/lib');
const NOT_A_REPO = resolve('/plain');
const git = fakeGit({
  [MAIN]: { commonDir: join(MAIN, '.git'), topLevel: MAIN },
  [WT_PKG]: { commonDir: join(MAIN, '.git'), prefix: 'pkg/a/', topLevel: resolve('/repo', 'wt') },
});
const layer = Layer.merge(mockHostLayer, git);

describe('creating a directory Project in a git repo', () => {
  it.effect(
    'maps a worktree subfolder to the primary checkout root, named from the root, keeping the Additional directories',
    () =>
      Effect.gen(function* () {
        const registry = yield* freshRegistry;
        yield* seedHub(registry, []);
        const { project } = yield* createProjectInApp(registry, {
          _tag: 'directory',
          additionalDirectories: [LIB],
          cwd: WT_PKG,
        });
        assert.strictEqual(project.cwd, MAIN);
        assert.strictEqual(project.name, 'main');
        assert.deepStrictEqual(project.additionalDirectories, [LIB]);
      }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect('is refused with a collision when the root already has that Project', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { projects } = yield* seedHub(registry, [MAIN]);
      const error = yield* createProjectInApp(registry, { _tag: 'directory', cwd: WT_PKG }).pipe(Effect.flip);
      assert.strictEqual(error._tag, 'ProjectCollision');
      assert.strictEqual((error as { existingProjectId: string }).existingProjectId, projects[0].id);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect('a folder outside git stays as picked', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry, []);
      const { project } = yield* createProjectInApp(registry, { _tag: 'directory', cwd: NOT_A_REPO });
      assert.strictEqual(project.cwd, NOT_A_REPO);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect('ensureProjectForPath returns the existing root Project for a worktree folder, creating none', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { projects } = yield* seedHub(registry, [MAIN]);
      const result = yield* ensureProjectForPath(registry, WT_PKG);
      assert.isFalse(result.created);
      assert.strictEqual(result.project.id, projects[0].id);
      assert.lengthOf(yield* hubStore.listProjects({}), 1);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
});
