import { join, resolve } from 'node:path';

/**
 * A session in a git folder is tracked under the Project at its repo's primary checkout root (a linked worktree or a
 * subfolder of either maps to it), and a VS Code window in one uses that Project as its window Project.
 */
import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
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
import { resolveWindowProjectFolder } from './workspaceProject.ts';

const MAIN = resolve('/repo', 'main');
const WT = resolve('/repo', 'wt');
const MAIN_PKG = join(MAIN, 'pkg', 'a');
const WT_PKG = join(WT, 'pkg', 'a');
const LIB = resolve('/lib');
const GIT: Record<string, FakeGitAnswer> = {
  [MAIN]: { commonDir: join(MAIN, '.git'), topLevel: MAIN },
  [MAIN_PKG]: { commonDir: join(MAIN, '.git'), prefix: 'pkg/a/', topLevel: MAIN },
  [WT]: { commonDir: join(MAIN, '.git'), topLevel: WT },
  [WT_PKG]: { commonDir: join(MAIN, '.git'), prefix: 'pkg/a/', topLevel: WT },
};
const host = (git: Record<string, FakeGitAnswer>) => Layer.merge(mockHostLayer, fakeGit(git));
const rowOf = (registry: AtomRegistry.AtomRegistry) =>
  registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0];

describe('trackSession in a git folder (desktop)', () => {
  it.effect(
    'a linked worktree, a worktree subfolder and a primary subfolder join the root Project, keeping their cwd',
    () =>
      Effect.gen(function* () {
        for (const cwd of [WT, WT_PKG, MAIN_PKG]) {
          const registry = yield* freshRegistry;
          const { projects } = yield* seedHub(registry, [MAIN]);
          registry.set(sessionListScopeAtom, { _tag: 'Projects' });
          yield* trackSession(registry, CODEX, { cwd, sessionId: 's1' }, { origin: 'created' });
          assert.strictEqual(rowOf(registry)?.projectId, projects[0].id);
          assert.strictEqual(rowOf(registry)?.cwd, cwd);
          assert.lengthOf(yield* hubStore.listProjects({}), 1);
        }
      }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect(
    'a Workstream session in a chosen folder (exact) joins the root Project with the same Additional directories',
    () =>
      Effect.gen(function* () {
        const registry = yield* freshRegistry;
        const { projects } = yield* seedHub(registry, [MAIN]);
        registry.set(sessionListScopeAtom, { _tag: 'Projects' });
        yield* trackSession(
          registry,
          CODEX,
          { cwd: WT, sessionId: 's1' },
          { origin: 'created', projectMatch: 'exact' },
        );
        assert.strictEqual(rowOf(registry)?.projectId, projects[0].id);
      }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect("with no root Project, creates it with the session's Additional directories", () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry, []);
      registry.set(sessionListScopeAtom, { _tag: 'Projects' });
      yield* trackSession(
        registry,
        CODEX,
        { additionalDirectories: [LIB], cwd: WT_PKG, sessionId: 's1' },
        { origin: 'created', projectMatch: 'exact' },
      );
      const projects = yield* hubStore.listProjects({});
      assert.deepStrictEqual(
        projects.map(project => [project.cwd, project.additionalDirectories]),
        [[MAIN, [LIB]]],
      );
      assert.strictEqual(rowOf(registry)?.projectId, projects[0]?.id);
      assert.strictEqual(rowOf(registry)?.cwd, WT_PKG);
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('creating the root Project captures project_created; joining an existing one captures nothing', () =>
    Effect.gen(function* () {
      const analytics = makeRecordingAnalytics();
      const registry = yield* freshRegistry;
      yield* seedHub(registry, []);
      registry.set(sessionListScopeAtom, { _tag: 'Projects' });
      const layer = Layer.merge(host(GIT), analytics.layer);
      yield* trackSession(registry, CODEX, { cwd: WT, sessionId: 's1' }, { origin: 'created' }).pipe(
        Effect.provide(layer),
      );
      yield* trackSession(registry, CODEX, { cwd: MAIN_PKG, sessionId: 's2' }, { origin: 'created' }).pipe(
        Effect.provide(layer),
      );
      assert.deepStrictEqual(summarize(analytics.events), [
        { name: 'project_created', properties: { kind: 'directory' } },
      ]);
    }).pipe(Effect.scoped),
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
      assert.isUndefined(rowOf(registry)?.projectId);
      assert.lengthOf(yield* hubStore.listProjects({}), 1);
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
      assert.strictEqual(rowOf(registry)?.projectId, projects[1].id);
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('git missing: tracking still succeeds, with no Project and none created', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry, [MAIN]);
      registry.set(sessionListScopeAtom, { _tag: 'Projects' });
      yield* trackSession(registry, CODEX, { cwd: WT, sessionId: 's1' }, { origin: 'created' });
      assert.isUndefined(rowOf(registry)?.projectId);
      assert.strictEqual(rowOf(registry)?.sessionId, 's1');
      assert.lengthOf(yield* hubStore.listProjects({}), 1);
    }).pipe(Effect.scoped, Effect.provide(host({ [WT]: 'missing' }))),
  );
});

describe('a VS Code window in a git folder', () => {
  it.effect('opening a worktree or subfolder window points the window Project at the root Project', () =>
    Effect.gen(function* () {
      for (const cwd of [WT, MAIN_PKG]) {
        const registry = yield* freshRegistry;
        const { projects } = yield* seedHub(registry, [MAIN]);
        registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd });
        yield* resolveWindowProjectFolder(registry);
        assert.strictEqual(registry.get(windowProjectIdAtom), projects[0].id);
      }
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('tracking reuses the root Project as the window Project instead of creating one', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { projects } = yield* seedHub(registry, [MAIN]);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: WT });
      yield* resolveWindowProjectFolder(registry);
      yield* trackSession(registry, CODEX, { cwd: WT, sessionId: 's1' }, { origin: 'created' });
      assert.strictEqual(registry.get(windowProjectIdAtom), projects[0].id);
      assert.strictEqual(rowOf(registry)?.projectId, projects[0].id);
      assert.lengthOf(yield* hubStore.listProjects({}), 1);
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('with no Project at the root, the window gets one at the root, never at the worktree', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry, []);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: WT });
      yield* resolveWindowProjectFolder(registry);
      yield* trackSession(registry, CODEX, { cwd: WT, sessionId: 's1' }, { origin: 'created' });
      const projects = yield* hubStore.listProjects({});
      assert.deepStrictEqual(
        projects.map(project => project.cwd),
        [MAIN],
      );
      assert.strictEqual(registry.get(windowProjectIdAtom), projects[0]?.id);
      assert.strictEqual(rowOf(registry)?.cwd, WT);
    }).pipe(Effect.scoped, Effect.provide(host(GIT))),
  );

  it.effect('git missing: the window gets its own Project at its cwd as before', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry, []);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: WT });
      yield* resolveWindowProjectFolder(registry);
      yield* trackSession(registry, CODEX, { cwd: WT, sessionId: 's1' }, { origin: 'created' });
      const projects = yield* hubStore.listProjects({});
      assert.deepStrictEqual(
        projects.map(project => project.cwd),
        [WT],
      );
    }).pipe(Effect.scoped, Effect.provide(host({ [WT]: 'missing' }))),
  );

  it.effect('a window scope that changed during the git lookup is not pointed at the stale root', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry, [MAIN]);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: WT });
      const moved = () => {
        registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: resolve('/elsewhere') });
      };
      yield* resolveWindowProjectFolder(registry).pipe(
        Effect.provide(Layer.merge(mockHostLayer, fakeGit(GIT, [], moved))),
      );
      assert.isUndefined(registry.get(windowProjectIdAtom));
    }).pipe(Effect.scoped),
  );
});
