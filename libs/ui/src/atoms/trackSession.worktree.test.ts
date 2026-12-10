import { join, resolve } from 'node:path';

/** A session created in a linked git worktree is tracked under its repo's Project (desktop), and a VS Code window on one reuses it. */
import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { fakeGit } from '../host/fakeGit.testing.ts';
import type { FakeGitAnswer } from '../host/fakeGit.testing.ts';
import { hubStore } from '../host/hubStore.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { CODEX, freshRegistry } from './fakeAgent.testing.ts';
import { seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { windowProjectIdAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { trackSession } from './trackSession.ts';
import { foldWindowProject } from './workspaceProject.ts';

const MAIN = resolve('/repo', 'main');
const WT = resolve('/repo', 'wt');
const GIT: Record<string, FakeGitAnswer> = {
  [MAIN]: { commonDir: join(MAIN, '.git'), topLevel: MAIN },
  [WT]: { commonDir: join(MAIN, '.git'), topLevel: WT },
};
const host = (git: Record<string, FakeGitAnswer>) => Layer.merge(mockHostLayer, fakeGit(git));
const projectIdOf = (registry: AtomRegistry.AtomRegistry) =>
  registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0]?.projectId;

describe('trackSession in a git worktree (desktop)', () => {
  it.effect('joins the Project of the primary checkout and creates no second Project', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { projects } = yield* seedHub(registry, [MAIN]);
      registry.set(sessionListScopeAtom, { _tag: 'Projects' });
      yield* trackSession(registry, CODEX, { cwd: WT, sessionId: 's1' }, { origin: 'created' });
      assert.strictEqual(projectIdOf(registry), projects[0].id);
      assert.lengthOf(yield* hubStore.listProjects({}), 1);
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('a Workstream new session in a chosen worktree (exact match) still joins the repo Project', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { projects } = yield* seedHub(registry, [MAIN]);
      registry.set(sessionListScopeAtom, { _tag: 'Projects' });
      yield* trackSession(registry, CODEX, { cwd: WT, sessionId: 's1' }, { origin: 'created', projectMatch: 'exact' });
      assert.strictEqual(projectIdOf(registry), projects[0].id);
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('an exact match in a directory of no Project and no repo stays projectless', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry, [MAIN]);
      registry.set(sessionListScopeAtom, { _tag: 'Projects' });
      yield* trackSession(
        registry,
        CODEX,
        { cwd: resolve('/nowhere'), sessionId: 's1' },
        { origin: 'created', projectMatch: 'exact' },
      );
      assert.isUndefined(projectIdOf(registry));
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('an explicit Project wins over git', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { projects } = yield* seedHub(registry, [MAIN, resolve('/elsewhere')]);
      registry.set(sessionListScopeAtom, { _tag: 'Projects' });
      yield* trackSession(
        registry,
        CODEX,
        { cwd: WT, sessionId: 's1' },
        { origin: 'created', projectId: projects[1].id },
      );
      assert.strictEqual(projectIdOf(registry), projects[1].id);
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('git missing: tracking still succeeds, with no Project (the behavior before worktree folding)', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry, [MAIN]);
      registry.set(sessionListScopeAtom, { _tag: 'Projects' });
      yield* trackSession(registry, CODEX, { cwd: WT, sessionId: 's1' }, { origin: 'created' });
      assert.isUndefined(projectIdOf(registry));
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0]?.sessionId, 's1');
    }).pipe(Effect.scoped, Effect.provide(host({ [WT]: 'missing' }))),
  );
});

describe('a VS Code window on a git worktree', () => {
  it.effect('tracking reuses the repo Project as the window Project instead of creating one', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { projects } = yield* seedHub(registry, [MAIN]);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: WT });
      yield* trackSession(registry, CODEX, { cwd: WT, sessionId: 's1' }, { origin: 'created' });
      assert.strictEqual(registry.get(windowProjectIdAtom), projects[0].id);
      assert.strictEqual(projectIdOf(registry), projects[0].id);
      assert.lengthOf(yield* hubStore.listProjects({}), 1);
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('opening the window folds it before any session is tracked', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { projects } = yield* seedHub(registry, [MAIN]);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: WT });
      assert.isTrue(yield* foldWindowProject(registry));
      assert.strictEqual(registry.get(windowProjectIdAtom), projects[0].id);
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('with no Project in the repo, or git missing, the window gets its own Project as before', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry, []);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: WT });
      yield* trackSession(registry, CODEX, { cwd: WT, sessionId: 's1' }, { origin: 'created' });
      const projects = yield* hubStore.listProjects({});
      assert.deepStrictEqual(
        projects.map(project => project.cwd),
        [WT],
      );
      assert.strictEqual(registry.get(windowProjectIdAtom), projects[0]?.id);
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('a window scope that changed during the git lookup is not pointed at the stale owner', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry, [MAIN]);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: WT });
      const moved = () => {
        registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: resolve('/elsewhere') });
      };
      assert.isFalse(
        yield* foldWindowProject(registry).pipe(Effect.provide(Layer.merge(mockHostLayer, fakeGit(GIT, [], moved)))),
      );
      assert.isUndefined(registry.get(windowProjectIdAtom));
    }).pipe(Effect.scoped),
  );
});
