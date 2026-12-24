/**
 * A Project's default Additional directories: new sessions inherit them, existing sessions and open drafts do not change.
 * VS Code never reads them: it takes only its window's other workspace folders.
 */
import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { sameDirectories } from '@lib/orchestration/harness/sessionDirectories';
import { Effect, Exit, Layer } from 'effect';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { hubStore } from '../host/hubStore.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import { CODEX, freshRegistry, installFakeAgent, setPhase } from './fakeAgent.testing.ts';
import { seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { createProjectsAtoms, setProjectDirectories } from './projects.atoms.ts';
import { projectsAtom } from './projectsState.atoms.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import {
  bindVirtualOnUsable,
  editVirtual,
  ensureVirtual,
  setVirtualLaunchTarget,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';
import { workspaceDirectoriesAtom, workspaceFolderPathsAtom } from './workspaceFolderPaths.atoms.ts';
import { handleWorkspaceFoldersChanged } from './workspaceFolders.ts';

const P = resolve('/work/app');
const OTHER = resolve('/work/other');
const [X, Y] = [resolve('/lib/x'), resolve('/lib/y')];

const setup = Effect.fnUntraced(function* () {
  const analytics = makeRecordingAnalytics();
  const layer = Layer.mergeAll(mockHostLayer, analytics.layer);
  const requests: SessionRequest[] = [];
  const registry = yield* freshRegistry;
  yield* installFakeAgent([], { additionalDirectories: true, requests });
  const { projects } = yield* seedHub(registry, [P, OTHER]);
  const [app, other] = projects;
  const bind = Effect.gen(function* () {
    setPhase(registry, CODEX, 'connecting');
    yield* setVirtualLaunchTarget(registry, CODEX);
    setPhase(registry, CODEX, 'ready');
    yield* bindVirtualOnUsable(registry, CODEX);
  });
  return { analytics, app, bind, layer, other, registry, requests };
});

describe('a new desktop session in a Project with defaults', () => {
  it.effect('is created with the defaults, and the user can override them for that session only', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* setProjectDirectories(s.registry, s.app.id, [X, Y]);
      yield* ensureVirtual(s.registry, { project: s.app.id });
      yield* s.bind;
      assert.strictEqual(s.requests[0].params.cwd, P);
      assert.deepStrictEqual(s.requests[0].params.additionalDirectories, [X, Y]);

      yield* editVirtual(s.registry, { additionalDirectories: [X] });
      yield* bindVirtualOnUsable(s.registry, CODEX);
      assert.deepStrictEqual(s.requests.at(-1)?.params.additionalDirectories, [X]);
      assert.deepStrictEqual(
        s.registry.get(projectsAtom).find(project => project.id === s.app.id)?.additionalDirectories,
        [X, Y],
      );
    }).pipe(Effect.scoped),
  );

  it.effect("a Project without defaults sends none, and picking it clears another Project's", () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* setProjectDirectories(s.registry, s.app.id, [X]);
      yield* ensureVirtual(s.registry, { project: s.app.id });
      assert.deepStrictEqual(s.registry.get(virtualSessionAtom)?.additionalDirectories, [X]);
      yield* editVirtual(s.registry, { additionalDirectories: [], cwd: OTHER, projectId: s.other.id });
      assert.isTrue(sameDirectories(s.registry.get(virtualSessionAtom)?.additionalDirectories, undefined));
      yield* s.bind;
      assert.isFalse('additionalDirectories' in s.requests[0].params);
    }).pipe(Effect.scoped),
  );

  it.effect('editing the defaults leaves Tracked sessions and an open draft as they were', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* setProjectDirectories(s.registry, s.app.id, [X]);
      yield* ensureVirtual(s.registry, { project: s.app.id });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ additionalDirectories: [X], cwd: P, projectId: s.app.id, sessionId: 'old' }],
        sessions: { old: { ...initialSessionSnapshot('old', 'inactive'), additionalDirectories: [X], cwd: P } },
      }));

      yield* setProjectDirectories(s.registry, s.app.id, [Y]);

      const snapshot = s.registry.get(backendHarnessSnapshotAtom(CODEX));
      assert.deepStrictEqual(snapshot.sessionHistory[0].additionalDirectories, [X]);
      assert.deepStrictEqual(snapshot.sessions.old.additionalDirectories, [X]);
      assert.deepStrictEqual(s.registry.get(virtualSessionAtom)?.additionalDirectories, [X]);
      // A session created after the edit gets the new set.
      yield* ensureVirtual(s.registry, { patchCwdIfSelectedVirtual: true, project: s.app.id });
      assert.deepStrictEqual(s.registry.get(virtualSessionAtom)?.additionalDirectories, [Y]);
    }).pipe(Effect.scoped),
  );

  it.effect('clearing empties the list, and each change records only the count', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const { setProjectDirectoriesAtomFn } = createProjectsAtoms(createHostRuntime(s.layer));
      yield* runAtomFn(s.registry, setProjectDirectoriesAtomFn, { directories: [X, Y], projectId: s.app.id });
      yield* runAtomFn(s.registry, setProjectDirectoriesAtomFn, { directories: [], projectId: s.app.id });
      assert.deepStrictEqual(
        s.registry.get(projectsAtom).find(project => project.id === s.app.id)?.additionalDirectories,
        [],
      );
      assert.deepStrictEqual(summarize(s.analytics.events), [
        { name: 'project_directories_changed', properties: { directory_count: 2 } },
        { name: 'project_directories_changed', properties: { directory_count: 0 } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('a save that changes nothing records no event', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const { setProjectDirectoriesAtomFn } = createProjectsAtoms(createHostRuntime(s.layer));
      yield* runAtomFn(s.registry, setProjectDirectoriesAtomFn, { directories: [X], projectId: s.app.id });
      yield* runAtomFn(s.registry, setProjectDirectoriesAtomFn, { directories: [X], projectId: s.app.id });
      assert.strictEqual(s.analytics.events.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('an edit that would make two Projects identical is refused and changes nothing', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* hubStore.createProject({ _tag: 'directory', additionalDirectories: [X], cwd: P, name: 'Twin' });
      const exit = yield* Effect.exit(setProjectDirectories(s.registry, s.app.id, [X]));
      assert.isTrue(Exit.isFailure(exit));
      assert.deepStrictEqual(
        (yield* hubStore.listProjects({})).find(project => project.id === s.app.id)?.additionalDirectories,
        [],
      );
    }).pipe(Effect.scoped),
  );
});

describe("VS Code: only the window's other workspace folders, never a Project's defaults", () => {
  const [W, A, B] = [resolve('/w'), resolve('/a'), resolve('/b')];

  it.effect('lists the other folders, minus the cwd, de-duplicated', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      registry.set(workspaceFolderPathsAtom, [W, A, B, A, W]);
      assert.deepStrictEqual(registry.get(workspaceDirectoriesAtom).additionalDirectories, [A, B]);
    }).pipe(Effect.scoped),
  );

  it.effect('a Project at the same folder with Additional directories does not leak into new sessions', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: P });
      s.registry.set(workspaceFolderPathsAtom, [P, A]);
      yield* setProjectDirectories(s.registry, s.app.id, [X]);
      yield* ensureVirtual(s.registry, { cwd: P });
      assert.deepStrictEqual(s.registry.get(virtualSessionAtom)?.additionalDirectories, [A]);

      yield* handleWorkspaceFoldersChanged(s.registry, { paths: [P, A, B] }).pipe(Effect.provide(mockHostLayer));
      assert.deepStrictEqual(s.registry.get(virtualSessionAtom)?.additionalDirectories, [A, B]);
    }).pipe(Effect.scoped),
  );
});
