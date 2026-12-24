/** A Workspace project is a virtual cwd: the Agent only ever receives its first folder as cwd, and sessions record the file. */
import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Deferred, Effect, Fiber, FileSystem, Layer } from 'effect';

import { createHostRuntime } from '../createHostRuntime.ts';
import { projectsSessionListScope } from '../host/sessionListScope.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import {
  advertise,
  CODEX,
  enableProviders,
  freshRegistry,
  gated,
  installFakeAgent,
  setPhase,
} from './fakeAgent.testing.ts';
import { seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { projectMembershipAtom } from './projects.atoms.ts';
import { workspaceFilesAtom } from './projectsState.atoms.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { archiveProject } from './sessionTeardown.ts';
import {
  bindVirtualOnUsable,
  createVirtualSessionAtoms,
  editVirtual,
  ensureVirtual,
  ensureVirtualInProject,
  select,
  selectVirtualProject,
  sendVirtual,
  setVirtualLaunchTarget,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';

const W = resolve('/home/operator/ws/app.code-workspace');
const [A, B, C] = [resolve('/home/operator/ws/a'), resolve('/home/operator/ws/b'), resolve('/home/operator/ws/c')];
const D = resolve('/dir/plain');
const W2 = resolve('/home/operator/ws/other.code-workspace');
const SOLO = resolve('/home/operator/ws/solo.code-workspace');
const BAD = resolve('/home/operator/ws/gone.code-workspace');
const UNREAD = resolve('/home/operator/ws/unread.code-workspace');

const setup = Effect.fnUntraced(function* (agent: Parameters<typeof installFakeAgent>[1] = {}) {
  const store = new Map<string, MapFsEntry>([A, B, C, D].map(dir => [dir, { kind: 'dir' }]));
  const layer = Layer.mergeAll(mockHostLayer, mapFsTestServices(store));
  const requests: SessionRequest[] = [];
  const registry = yield* freshRegistry;
  enableProviders(registry, [CODEX]);
  yield* installFakeAgent([], { additionalDirectories: true, requests, ...agent });
  registry.set(workspaceFilesAtom, {
    [W]: { _tag: 'Resolved', folders: [A, B, C] },
    [W2]: { _tag: 'Resolved', folders: [A, B, C] },
    [SOLO]: { _tag: 'Resolved', folders: [A] },
    [BAD]: { _tag: 'Failed', message: 'The workspace file could not be read' },
  });
  const { projects } = yield* seedHub(registry, [W, W2, SOLO, D, A, BAD, UNREAD]);
  const idByPath = new Map(projects.map(project => [project.workspaceFile ?? project.cwd ?? '', project.id]));
  /** The id of the seeded Project at a directory or Workspace file path. */
  const id = (path: string): string => idByPath.get(path) ?? path;
  const bind = Effect.gen(function* () {
    setPhase(registry, CODEX, 'connecting');
    yield* setVirtualLaunchTarget(registry, CODEX);
    setPhase(registry, CODEX, 'ready');
    yield* bindVirtualOnUsable(registry, CODEX);
  });
  return { bind, id, layer, registry, requests, store };
});

describe('creating a session in a Workspace project', () => {
  it.effect('sends the first folder as cwd and the rest as Additional directories, never the file path', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* ensureVirtual(s.registry, { project: s.id(W) });
      yield* s.bind;
      assert.strictEqual(s.requests.length, 1);
      assert.strictEqual(s.requests[0].params.cwd, A);
      assert.deepStrictEqual(s.requests[0].params.additionalDirectories, [B, C]);
      const [session] = Object.values(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessions);
      assert.strictEqual(session.cwd, A);
      assert.strictEqual(session.workspaceFile, W);
      assert.isFalse(JSON.stringify(s.requests).includes('code-workspace'));
    }).pipe(Effect.scoped),
  );

  it.effect('picking a directory Project afterwards clears the folders and the file', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* ensureVirtual(s.registry, { project: s.id(W) });
      yield* selectVirtualProject(s.registry, s.id(D));
      assert.deepStrictEqual(
        [s.registry.get(virtualSessionAtom)?.cwd, s.registry.get(virtualSessionAtom)?.workspaceFile],
        [D, undefined],
      );
      yield* s.bind;
      assert.strictEqual(s.requests.at(-1)?.params.cwd, D);
      assert.isFalse('additionalDirectories' in (s.requests.at(-1)?.params ?? {}));
    }).pipe(Effect.scoped),
  );

  it.effect('picking a Workspace project for an existing draft re-binds with its folders', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* ensureVirtual(s.registry, { project: s.id(D) });
      yield* s.bind;
      yield* selectVirtualProject(s.registry, s.id(W));
      yield* Effect.yieldNow;
      yield* bindVirtualOnUsable(s.registry, CODEX);
      assert.strictEqual(s.requests.at(-1)?.params.cwd, A);
      assert.deepStrictEqual(s.requests.at(-1)?.params.additionalDirectories, [B, C]);
    }).pipe(Effect.scoped),
  );

  it.effect('ensure and pick read the current Workspace file', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const atoms = createVirtualSessionAtoms(createHostRuntime(s.layer));
      s.store.set(W, { kind: 'file', content: JSON.stringify({ folders: [{ path: A }, { path: C }] }) });
      yield* runAtomFn(s.registry, atoms.ensureVirtualSessionAtomFn, { project: s.id(W) });
      assert.deepStrictEqual(s.registry.get(virtualSessionAtom)?.additionalDirectories, [C]);
      yield* runAtomFn(s.registry, atoms.selectVirtualProjectAtomFn, s.id(D));
      s.store.set(W, { kind: 'file', content: JSON.stringify({ folders: [{ path: B }, { path: C }] }) });
      yield* runAtomFn(s.registry, atoms.selectVirtualProjectAtomFn, s.id(W));
      assert.strictEqual(s.registry.get(virtualSessionAtom)?.cwd, B);
      assert.deepStrictEqual(s.registry.get(virtualSessionAtom)?.additionalDirectories, [C]);
    }).pipe(Effect.scoped),
  );

  it.effect('a newer project selection wins over a pending Workspace read', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.store.set(W, { kind: 'file', content: JSON.stringify({ folders: [{ path: A }] }) });
      const started = yield* Deferred.make<undefined>();
      const release = yield* Deferred.make<undefined>();
      const fs = yield* FileSystem.FileSystem.pipe(Effect.provide(s.layer));
      const old = yield* ensureVirtualInProject(s.registry, { project: s.id(W) }).pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          readFileString: (...args) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(started, undefined);
              yield* Deferred.await(release);
              return yield* fs.readFileString(...args);
            }),
        }),
        Effect.provide(s.layer),
        Effect.forkChild,
      );
      yield* Deferred.await(started);
      yield* ensureVirtualInProject(s.registry, { project: s.id(D) }).pipe(Effect.provide(s.layer));
      yield* Deferred.succeed(release, undefined);
      assert.isFalse(yield* Fiber.join(old));
      assert.strictEqual(s.registry.get(virtualSessionAtom)?.cwd, D);
    }).pipe(Effect.scoped),
  );

  it.effect('reset reads current folders without changing the Virtual draft', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(sessionListScopeAtom, projectsSessionListScope);
      s.registry.set(workspaceFilesAtom, { [W]: { _tag: 'Resolved', folders: [A, B] } });
      yield* ensureVirtual(s.registry, { project: s.id(W) });
      s.store.set(W, { kind: 'file', content: JSON.stringify({ folders: [{ path: A }, { path: C }] }) });
      const atoms = createVirtualSessionAtoms(createHostRuntime(s.layer));
      const directories = yield* runAtomFn(s.registry, atoms.resetVirtualDirectoriesAtomFn, undefined);
      assert.deepStrictEqual(directories, [C]);
      assert.deepStrictEqual(s.registry.get(virtualSessionAtom)?.additionalDirectories, [B]);
    }).pipe(Effect.scoped),
  );

  it.effect('an unresolved Workspace project never reaches the Agent', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const error = yield* Effect.flip(ensureVirtual(s.registry, { project: s.id(BAD) }));
      assert.strictEqual(error._tag, 'ProjectUnresolved');
      const unread = yield* Effect.flip(selectVirtualProject(s.registry, s.id(UNREAD)));
      assert.strictEqual(unread._tag, 'ProjectUnresolved');
      assert.deepStrictEqual(s.requests, []);
      assert.isNull(s.registry.get(virtualSessionAtom));
    }).pipe(Effect.scoped),
  );
});

describe('a Bound session keeps the latest Workspace file of its draft', () => {
  type Setup = Effect.Success<ReturnType<typeof setup>>;
  const liveOf = (s: Setup) => Object.values(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessions);
  const activeSessionIds = (s: Setup, project: string) =>
    s.registry.get(projectMembershipAtom(s.id(project))).activeSessions.map(t => t.sessionId);
  /** Completes once the background teardown of a released Bound session has emptied the live sessions. */
  const untilTornDown = (s: Setup) => Effect.repeat(Effect.yieldNow, { until: () => liveOf(s).length === 0 });

  it.effect(
    'switching between identical Workspace projects mid-Bind joins the Bind, then Send and Stop tracking follow B',
    () =>
      Effect.gen(function* () {
        const gate = yield* gated;
        const s = yield* setup({ duringNew: gate.during });
        yield* ensureVirtual(s.registry, { project: s.id(W) });
        const binding = yield* Effect.forkChild(s.bind);
        yield* gate.started;
        yield* selectVirtualProject(s.registry, s.id(W2));
        // Subscribe before releasing: the first snapshot carrying the session must already hold the latest file, and the
        // Bound id must be published with it.
        const seen: { boundId: string | undefined; workspaceFile: string | undefined }[] = [];
        const unsubscribe = s.registry.subscribe(backendHarnessSnapshotAtom(CODEX), snapshot => {
          const [session] = Object.values(snapshot.sessions);
          if (session !== undefined) {
            seen.push({
              boundId: s.registry.get(virtualSessionAtom)?.sessionId,
              workspaceFile: session.workspaceFile,
            });
          }
        });
        yield* gate.release;
        yield* Fiber.join(binding);
        unsubscribe();

        assert.strictEqual(s.requests.length, 1);
        const [session] = liveOf(s);
        assert.deepStrictEqual(seen[0], { boundId: session.sessionId, workspaceFile: W2 });
        assert.strictEqual(session.workspaceFile, W2);
        assert.strictEqual(s.registry.get(virtualSessionAtom)?.sessionId, session.sessionId);
        assert.deepStrictEqual(activeSessionIds(s, W2), [session.sessionId]);
        assert.deepStrictEqual(activeSessionIds(s, W), []);

        // Send Materializes the Bound session: live, and its History row is stamped with B.
        yield* editVirtual(s.registry, { draft: 'hello' });
        yield* sendVirtual(s.registry, () => Effect.void).pipe(Effect.provide(s.layer));
        assert.strictEqual(s.requests.length, 1);
        assert.strictEqual(liveOf(s)[0].sessionId, session.sessionId);
        assert.strictEqual(liveOf(s)[0].workspaceFile, W2);
        const history = s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
        assert.deepStrictEqual(
          history.filter(entry => entry.sessionId === session.sessionId).map(entry => entry.workspaceFile),
          [W2],
        );

        // Stopping A leaves the session alone; stopping B closes it.
        yield* archiveProject(s.registry, s.id(W)).pipe(Effect.provide(s.layer));
        assert.strictEqual(liveOf(s)[0].status, 'active');
        yield* archiveProject(s.registry, s.id(W2)).pipe(Effect.provide(s.layer));
        assert.notStrictEqual(liveOf(s)[0]?.status, 'active');
        assert.isFalse(
          s.registry
            .get(backendHarnessSnapshotAtom(CODEX))
            .sessionHistory.some(entry => entry.sessionId === session.sessionId),
        );
      }).pipe(Effect.scoped),
  );

  it.effect('stopping tracking of B while the session is still Bound closes it; A leaves it alone', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringNew: gate.during });
      yield* ensureVirtual(s.registry, { project: s.id(W) });
      const binding = yield* Effect.forkChild(s.bind);
      yield* gate.started;
      yield* selectVirtualProject(s.registry, s.id(W2));
      yield* gate.release;
      yield* Fiber.join(binding);
      const [session] = liveOf(s);

      yield* archiveProject(s.registry, s.id(W)).pipe(Effect.provide(s.layer));
      assert.strictEqual(s.registry.get(virtualSessionAtom)?.sessionId, session.sessionId);
      assert.strictEqual(liveOf(s).length, 1);

      yield* archiveProject(s.registry, s.id(W2)).pipe(Effect.provide(s.layer));
      yield* untilTornDown(s);
      assert.isUndefined(s.registry.get(virtualSessionAtom)?.sessionId);
    }).pipe(Effect.scoped),
  );

  it.effect('reselecting a retained draft in another identical Workspace project restamps the Bound session', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* ensureVirtual(s.registry, { project: s.id(W) });
      yield* editVirtual(s.registry, { draft: 'keep me' });
      yield* s.bind;
      const [session] = liveOf(s);
      // Leaving a draft with content retains it (and its Bound session).
      yield* select(s.registry, undefined);
      assert.strictEqual(s.registry.get(virtualSessionAtom)?.draft, 'keep me');
      yield* ensureVirtual(s.registry, { project: s.id(W2) });

      assert.strictEqual(s.requests.length, 1);
      assert.strictEqual(liveOf(s)[0].sessionId, session.sessionId);
      assert.strictEqual(liveOf(s)[0].workspaceFile, W2);
      assert.strictEqual(s.registry.get(virtualSessionAtom)?.workspaceFile, W2);
    }).pipe(Effect.scoped),
  );

  it.effect('switching to an identical directory Project mid-Bind clears the Workspace file', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringNew: gate.during });
      yield* ensureVirtual(s.registry, { project: s.id(SOLO) });
      const binding = yield* Effect.forkChild(s.bind);
      yield* gate.started;
      yield* selectVirtualProject(s.registry, s.id(A));
      yield* gate.release;
      yield* Fiber.join(binding);

      assert.strictEqual(s.requests.length, 1);
      const [session] = liveOf(s);
      assert.isFalse('workspaceFile' in session);
      assert.isUndefined(s.registry.get(virtualSessionAtom)?.workspaceFile);
      assert.strictEqual(s.registry.get(virtualSessionAtom)?.sessionId, session.sessionId);
    }).pipe(Effect.scoped),
  );
});

describe('activating a session created in a Workspace project', () => {
  const activate = Effect.fnUntraced(function* (options: {
    readonly file?: string;
    readonly stored: readonly string[];
  }) {
    const s = yield* setup();
    const atoms = createSessionLifecycleAtoms(createHostRuntime(s.layer));
    if (options.file !== undefined) s.store.set(W, { kind: 'file', content: options.file });
    updateHarnessSnapshot(s.registry, CODEX, current => ({
      ...current,
      sessionHistory: [{ additionalDirectories: options.stored, cwd: A, sessionId: 's1', workspaceFile: W }],
      sessions: { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: A } },
    }));
    advertise(s.registry, CODEX, {
      agentCapabilities: { loadSession: true, sessionCapabilities: { additionalDirectories: {} } },
    });
    yield* runAtomFn(s.registry, atoms.activateSessionAtomFn, { launchTarget: CODEX, sessionId: 's1' });
    return s.requests[0];
  });

  it.effect("sends the file's current folders minus the stored cwd, keeping the stored cwd", () =>
    Effect.gen(function* () {
      const request = yield* activate({
        file: JSON.stringify({ folders: [{ path: A }, { path: C }, { path: resolve('/home/operator/ws/new') }] }),
        stored: [B, C],
      });
      assert.strictEqual(request.params.cwd, A);
      assert.deepStrictEqual(request.params.additionalDirectories, [C, resolve('/home/operator/ws/new')]);
    }).pipe(Effect.scoped),
  );

  it.effect('a first folder that moved still activates with the stored cwd', () =>
    Effect.gen(function* () {
      const request = yield* activate({
        file: JSON.stringify({ folders: [{ path: resolve('/home/operator/ws/moved') }, { path: A }, { path: B }] }),
        stored: [B],
      });
      assert.strictEqual(request.params.cwd, A);
      assert.deepStrictEqual(request.params.additionalDirectories, [resolve('/home/operator/ws/moved'), B]);
    }).pipe(Effect.scoped),
  );

  it.effect('falls back to the stored list when the file is missing or unusable', () =>
    Effect.gen(function* () {
      const missing = yield* activate({ stored: [B, C] });
      assert.deepStrictEqual(missing.params.additionalDirectories, [B, C]);
      const unusable = yield* activate({ file: '{"folders":[]}', stored: [B] });
      assert.deepStrictEqual(unusable.params.additionalDirectories, [B]);
    }).pipe(Effect.scoped),
  );
});
