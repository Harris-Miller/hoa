/** Import Confirm commits only on success (ADR 0014): nothing is tracked, persisted, added as a Project or Selected while it loads. */
import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { toLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { applyLiveSessionUpdate, reconcileConnectionLost } from '@lib/orchestration/harness/harnessStateTransitions';
import { Deferred, Effect, Exit, Fiber, Layer } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import type { AtomRegistry } from 'effect/reactivity';

import { createHostRuntime } from '../createHostRuntime.ts';
import { hubStore } from '../host/hubStore.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { advertise, CODEX, connectFakeAgent, enableProviders, freshRegistry } from './fakeAgent.testing.ts';
import { hydrateHarnessCaches } from './harnessHydration.ts';
import { seedHub } from './hubProjects.testing.ts';
import { createImportSessionsAtoms, importSession } from './importSessions.atoms.ts';
import { readTrackedSessions, trackedSessionRows } from './legacyStores.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { projectsAtom } from './projectsState.atoms.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { settleTrackedSessionWrites } from './trackedSessions/index.ts';
import { discardVirtual, ensureVirtual, updateVirtualDraft, virtualSessionAtom } from './virtualSession.atoms.ts';

const PROJ = resolve('/proj');
const WS = resolve('/home/operator/ws/app.code-workspace');

const flush = Effect.gen(function* () {
  for (let i = 0; i < 20; i += 1) yield* Effect.yieldNow;
});

const listedRow = (sessionId: string, extra: Record<string, unknown> = {}) => ({
  _meta: { jetbrains: { air: { lastPromptAt: '2026-01-01T00:00:00Z' } } },
  cwd: PROJ,
  sessionId,
  title: 'Listed',
  ...extra,
});

/** An agent whose `session/load` waits on `release`, signalling `started` first. */
const setup = Effect.fnUntraced(function* (
  options: {
    readonly failLoad?: boolean;
    readonly fs?: (base: ReturnType<typeof mapFsTestServices>) => Layer.Layer<FileSystem>;
    readonly listed?: object;
    readonly project?: string;
    readonly scope?: 'Projects';
  } = {},
) {
  const store = new Map<string, MapFsEntry>([[PROJ, { kind: 'dir' }]]);
  if (options.project !== undefined) {
    store.set(options.project, { content: JSON.stringify({ folders: [{ path: PROJ }] }), kind: 'file' });
  }
  const baseFs = mapFsTestServices(store);
  const layer = Layer.mergeAll(mockHostLayer, baseFs, options.fs?.(baseFs) ?? Layer.empty);
  const registry = yield* freshRegistry;
  enableProviders(registry, [CODEX]);
  registry.set(sessionListScopeAtom, options.scope === 'Projects' ? { _tag: 'Projects' } : { _tag: 'Cwd', cwd: PROJ });
  const atoms = createImportSessionsAtoms(createHostRuntime(layer));
  const started = yield* Deferred.make<boolean>();
  const release = yield* Deferred.make<boolean>();
  const loads: string[] = [];
  const closes: string[] = [];
  yield* connectFakeAgent(CODEX, {
    agent: {
      'session/list': () => Effect.succeed({ sessions: [options.listed ?? listedRow('a')] }),
      'session/close': ({ sessionId }: { sessionId: string }) => {
        closes.push(sessionId);
        return Effect.succeed({});
      },
      'session/load': ({ sessionId }: { sessionId: string }) => {
        loads.push(sessionId);
        return Deferred.succeed(started, true).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.andThen(options.failLoad === true ? Effect.fail('load-fail') : Effect.succeed({ configOptions: [] })),
        );
      },
    },
  });
  const capabilities = { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } };
  advertise(registry, CODEX, capabilities);
  // Desktop starts with the Project it imports into; VS Code's window Project is created when the session is tracked.
  const { projects: seeded } = yield* seedHub(
    registry,
    options.scope === 'Projects' || options.project !== undefined ? [options.project ?? PROJ] : [],
  );
  const unsubscribe = yield* hydrateHarnessCaches(registry).pipe(Effect.provide(layer));
  yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
  yield* runAtomFn(registry, atoms.openImportAtomFn, seeded[0] === undefined ? { cwd: PROJ } : seeded[0].id);
  const snapshot = () => registry.get(backendHarnessSnapshotAtom(CODEX));
  const settle = Effect.gen(function* () {
    yield* flush;
    yield* Effect.promise(settleTrackedSessionWrites);
    yield* flush;
  });
  /** What the hub holds for the launch target, as JSON (empty when it holds nothing). */
  const onDisk = Effect.gen(function* () {
    yield* settle;
    const rows = trackedSessionRows(yield* readTrackedSessions(toLaunchTarget(CODEX)));
    return rows.length === 0 ? '' : JSON.stringify(rows);
  });
  /** The Projects in the hub (cwd, or Workspace file). */
  const projects = hubStore
    .listProjects({})
    .pipe(Effect.map(listed => listed.map(project => project.cwd ?? project.workspaceFile ?? '')));
  const confirm = (sessionId = 'a') =>
    importSession(registry, { launchTarget: CODEX, sessionId }).pipe(Effect.provide(layer));
  return {
    atoms,
    capabilities,
    closes,
    confirm,
    layer,
    loads,
    onDisk,
    projects,
    registry,
    release,
    snapshot,
    started,
  };
});

describe('Import confirm commits only on success', () => {
  it.effect('changes no History, disk, Project or selection while the load is pending, then tracks once', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'other' });
      const confirming = yield* Effect.forkChild(s.confirm());
      yield* Deferred.await(s.started);
      yield* flush;

      assert.deepStrictEqual(s.snapshot().sessionHistory, []);
      assert.strictEqual(s.snapshot().sessions.a.status, 'activating');
      assert.notInclude(yield* s.onDisk, '"a"');
      assert.deepStrictEqual(yield* s.projects, []);
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'other' });

      yield* Deferred.succeed(s.release, true);
      yield* Fiber.join(confirming);
      assert.deepStrictEqual(
        s.snapshot().sessionHistory.map(entry => entry.sessionId),
        ['a'],
      );
      assert.strictEqual(s.snapshot().sessions.a.status, 'active');
      assert.include(yield* s.onDisk, '"a"');
      assert.deepStrictEqual(yield* s.projects, [PROJ]);
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'a' });
    }).pipe(Effect.scoped),
  );

  it.effect('a failed load keeps the prior selection and leaves nothing behind', () =>
    Effect.gen(function* () {
      const s = yield* setup({ failLoad: true });
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'other' });
      const confirming = yield* Effect.forkChild(Effect.flip(s.confirm()));
      yield* Deferred.await(s.started);
      yield* Deferred.succeed(s.release, true);
      const error = yield* Fiber.join(confirming);

      assert.strictEqual(error._tag, 'ImportSessionFailed');
      assert.deepStrictEqual(s.snapshot().sessionHistory, []);
      assert.notProperty(s.snapshot().sessions, 'a');
      assert.notInclude(yield* s.onDisk, '"a"');
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'other' });
    }).pipe(Effect.scoped),
  );

  it.effect('an interrupted confirm cleans up, keeps the selection and releases the duplicate guard', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'other' });
      const confirming = yield* Effect.forkChild(s.confirm());
      yield* Deferred.await(s.started);
      yield* Fiber.interrupt(confirming);

      assert.notProperty(s.snapshot().sessions, 'a');
      assert.deepStrictEqual(s.snapshot().sessionHistory, []);
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'other' });

      yield* Deferred.succeed(s.release, true);
      yield* s.confirm();
      assert.strictEqual(s.snapshot().sessions.a.status, 'active');
    }).pipe(Effect.scoped),
  );

  it.effect('refuses a second simultaneous confirm of the same session', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const first = yield* Effect.forkChild(s.confirm());
      yield* Deferred.await(s.started);
      const error = yield* Effect.flip(s.confirm());
      assert.include(error.message, 'already being imported');
      yield* Deferred.succeed(s.release, true);
      yield* Fiber.join(first);
      assert.deepStrictEqual(s.loads, ['a']);
    }).pipe(Effect.scoped),
  );

  it.effect('Selects the session on success only while the selection is what it was at confirm', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'before' });
      const confirming = yield* Effect.forkChild(s.confirm());
      yield* Deferred.await(s.started);
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'moved' });
      yield* Deferred.succeed(s.release, true);
      yield* Fiber.join(confirming);
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'moved' });
      assert.strictEqual(s.snapshot().sessionHistory.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('Selects the session when the selection is unchanged', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* Deferred.succeed(s.release, true);
      yield* s.confirm();
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'a' });
    }).pipe(Effect.scoped),
  );

  it.effect('a reconnect while loading commits nothing and fails', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const confirming = yield* Effect.forkChild(Effect.exit(s.confirm()));
      yield* Deferred.await(s.started);
      advertise(s.registry, CODEX, { ...s.capabilities });
      yield* Deferred.succeed(s.release, true);
      const exit = yield* Fiber.join(confirming);
      assert.isTrue(Exit.isFailure(exit));
      assert.deepStrictEqual(s.snapshot().sessionHistory, []);
      assert.notStrictEqual(s.snapshot().sessions.a?.status, 'active'); // the new connection's entries are not Import's to drop
      assert.notInclude(yield* s.onDisk, '"a"');
      assert.deepStrictEqual(yield* s.projects, []);
    }).pipe(Effect.scoped),
  );

  it.effect('a real connection loss drops the provisional entry so the same Import retries', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const confirming = yield* Effect.forkChild(Effect.exit(s.confirm()));
      yield* Deferred.await(s.started);
      assert.isTrue(s.snapshot().sessions.a?.provisional);
      updateHarnessSnapshot(s.registry, CODEX, reconcileConnectionLost);
      assert.notProperty(s.snapshot().sessions, 'a');
      advertise(s.registry, CODEX, { ...s.capabilities });
      yield* Deferred.succeed(s.release, true);
      assert.isTrue(Exit.isFailure(yield* Fiber.join(confirming)));
      yield* s.confirm();
      assert.strictEqual(s.snapshot().sessions.a.status, 'active');
      assert.isUndefined(s.snapshot().sessions.a.provisional);
      assert.strictEqual(s.snapshot().sessionHistory.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('a connection loss keeps a sessions-map-only entry that is not Import-owned', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { a: initialSessionSnapshot('a', 'active') },
      }));
      updateHarnessSnapshot(s.registry, CODEX, reconcileConnectionLost);
      assert.strictEqual(s.snapshot().sessions.a.status, 'inactive');
    }).pipe(Effect.scoped),
  );

  it.effect('a row that appears independently while loading survives untouched', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const confirming = yield* Effect.forkChild(s.confirm());
      yield* Deferred.await(s.started);
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: PROJ, sessionId: 'a', title: 'Mine' }],
      }));
      yield* Deferred.succeed(s.release, true);
      yield* Fiber.join(confirming);
      assert.deepStrictEqual(
        s.snapshot().sessionHistory.map(entry => [entry.sessionId, entry.title]),
        [['a', 'Mine']],
      );
      assert.strictEqual(s.snapshot().sessions.a.status, 'active');
    }).pipe(Effect.scoped),
  );

  it.effect('an already tracked session keeps its row and is opened the ordinary way', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ archived: true, cwd: PROJ, sessionId: 'a', title: 'Mine' }],
      }));
      yield* Deferred.succeed(s.release, true);
      yield* s.confirm();
      const [row] = s.snapshot().sessionHistory;
      assert.deepStrictEqual([row.title, row.archived, s.snapshot().sessions.a.status], ['Mine', undefined, 'active']);
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'a' });
    }).pipe(Effect.scoped),
  );

  it.effect('refuses a session id that only an unrelated sessions-map entry holds, leaving it alone', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { a: initialSessionSnapshot('a', 'active') },
      }));
      const error = yield* Effect.flip(s.confirm());
      assert.strictEqual(error._tag, 'ImportSessionFailed');
      assert.deepStrictEqual(s.loads, []);
      assert.strictEqual(s.snapshot().sessions.a.status, 'active');
      assert.deepStrictEqual(s.snapshot().sessionHistory, []);
    }).pipe(Effect.scoped),
  );

  it.effect('carries the replayed title onto the committed row', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const confirming = yield* Effect.forkChild(s.confirm());
      yield* Deferred.await(s.started);
      updateHarnessSnapshot(
        s.registry,
        CODEX,
        current =>
          applyLiveSessionUpdate(current, 'a', { sessionUpdate: 'session_info_update', title: 'Replayed' }).snapshot,
      );
      assert.deepStrictEqual(s.snapshot().sessionHistory, []);
      yield* Deferred.succeed(s.release, true);
      yield* Fiber.join(confirming);
      assert.strictEqual(s.snapshot().sessionHistory[0].title, 'Replayed');
      assert.isUndefined(s.snapshot().sessions.a.replayInfo);
    }).pipe(Effect.scoped),
  );

  it.effect('an archived row is tracked unarchived', () =>
    Effect.gen(function* () {
      const s = yield* setup({
        listed: listedRow('a', {
          _meta: { jetbrains: { air: { archived: true, lastPromptAt: '2026-01-01T00:00:00Z' } } },
        }),
      });
      yield* Deferred.succeed(s.release, true);
      yield* s.confirm();
      assert.isUndefined(s.snapshot().sessionHistory[0].archived);
      assert.strictEqual(s.snapshot().sessions.a.status, 'active');
    }).pipe(Effect.scoped),
  );

  it.effect('a Desktop Project removed while loading commits nothing, closes the session and fails', () =>
    Effect.gen(function* () {
      const s = yield* setup({ scope: 'Projects' });
      const confirming = yield* Effect.forkChild(Effect.exit(s.confirm()));
      yield* Deferred.await(s.started);
      s.registry.set(projectsAtom, []);
      yield* Deferred.succeed(s.release, true);
      assert.isTrue(Exit.isFailure(yield* Fiber.join(confirming)));
      assert.deepStrictEqual(s.snapshot().sessionHistory, []);
      assert.notProperty(s.snapshot().sessions, 'a');
      assert.deepStrictEqual(s.closes, ['a']);
      assert.notInclude(yield* s.onDisk, '"a"');
    }).pipe(Effect.scoped),
  );

  it.effect('a Desktop Project still in the list tracks the session', () =>
    Effect.gen(function* () {
      const s = yield* setup({ scope: 'Projects' });
      yield* Deferred.succeed(s.release, true);
      yield* s.confirm();
      assert.strictEqual(s.snapshot().sessions.a.status, 'active');
      assert.strictEqual(s.snapshot().sessionHistory.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('a reconnect closes nothing on the new connection and leaves its activation alone', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const confirming = yield* Effect.forkChild(Effect.exit(s.confirm()));
      yield* Deferred.await(s.started);
      advertise(s.registry, CODEX, { ...s.capabilities });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { a: { ...initialSessionSnapshot('a', 'activating'), cwd: resolve('/other') } },
      }));
      yield* Deferred.succeed(s.release, true);
      assert.isTrue(Exit.isFailure(yield* Fiber.join(confirming)));
      yield* flush;
      assert.deepStrictEqual(s.closes, []);
      const mine = s.snapshot().sessions.a;
      assert.deepStrictEqual([mine.status, mine.cwd, mine.configuration], ['activating', resolve('/other'), undefined]);
    }).pipe(Effect.scoped),
  );

  it.effect('an already tracked session is selected only after it loads', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: PROJ, sessionId: 'a', title: 'Mine' }],
      }));
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'other' });
      const confirming = yield* Effect.forkChild(s.confirm());
      yield* Deferred.await(s.started);
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'other' });
      yield* Deferred.succeed(s.release, true);
      yield* Fiber.join(confirming);
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'a' });
    }).pipe(Effect.scoped),
  );

  it.effect('an already tracked session that fails to load keeps the selection', () =>
    Effect.gen(function* () {
      const s = yield* setup({ failLoad: true });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: PROJ, sessionId: 'a', title: 'Mine' }],
      }));
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'other' });
      const confirming = yield* Effect.forkChild(Effect.flip(s.confirm()));
      yield* Deferred.await(s.started);
      yield* Deferred.succeed(s.release, true);
      assert.strictEqual((yield* Fiber.join(confirming))._tag, 'ImportSessionFailed');
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'other' });
      assert.strictEqual(s.snapshot().sessionHistory.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('retrying an already tracked session still adds the VS Code Project', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: PROJ, sessionId: 'a', title: 'Mine' }],
      }));
      yield* Deferred.succeed(s.release, true);
      yield* s.confirm();
      assert.deepStrictEqual(yield* s.projects, [PROJ]);
    }).pipe(Effect.scoped),
  );

  it.effect('a subscriber never sees the tracked row while its session still activates', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const seen: string[] = [];
      const stop = s.registry.subscribe(backendHarnessSnapshotAtom(CODEX), snapshot => {
        if (snapshot.sessionHistory.some(entry => entry.sessionId === 'a')) {
          seen.push(snapshot.sessions.a?.status ?? 'none');
        }
      });
      yield* Deferred.succeed(s.release, true);
      yield* s.confirm();
      stop();
      assert.isAbove(seen.length, 0);
      assert.isTrue(seen.every(status => status === 'active'));
    }).pipe(Effect.scoped),
  );

  it.effect('the committed row keeps the latest valid title and the newest valid updated time', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const confirming = yield* Effect.forkChild(s.confirm());
      yield* Deferred.await(s.started);
      for (const update of [
        { title: 'First', updatedAt: '2026-03-01T00:00:00Z' },
        { title: 'Second', updatedAt: 'not-a-date' },
        { updatedAt: '2026-02-01T00:00:00Z' },
      ]) {
        updateHarnessSnapshot(
          s.registry,
          CODEX,
          current => applyLiveSessionUpdate(current, 'a', { sessionUpdate: 'session_info_update', ...update }).snapshot,
        );
      }
      yield* Deferred.succeed(s.release, true);
      yield* Fiber.join(confirming);
      const [row] = s.snapshot().sessionHistory;
      assert.deepStrictEqual([row.title, row.updatedAt], ['Second', '2026-03-01T00:00:00Z']);
    }).pipe(Effect.scoped),
  );

  it.effect('a failed load keeps an independent row but drops Import’s own session entry', () =>
    Effect.gen(function* () {
      const s = yield* setup({ failLoad: true });
      const confirming = yield* Effect.forkChild(Effect.exit(s.confirm()));
      yield* Deferred.await(s.started);
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: PROJ, sessionId: 'a', title: 'Mine' }],
      }));
      yield* Deferred.succeed(s.release, true);
      assert.isTrue(Exit.isFailure(yield* Fiber.join(confirming)));
      assert.deepStrictEqual(
        s.snapshot().sessionHistory.map(entry => entry.sessionId),
        ['a'],
      );
      assert.notProperty(s.snapshot().sessions, 'a');
    }).pipe(Effect.scoped),
  );

  it.effect('an interrupted confirm keeps an independent row but drops Import’s own session entry', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const confirming = yield* Effect.forkChild(s.confirm());
      yield* Deferred.await(s.started);
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: PROJ, sessionId: 'a', title: 'Mine' }],
      }));
      yield* Fiber.interrupt(confirming);
      assert.strictEqual(s.snapshot().sessionHistory.length, 1);
      assert.notProperty(s.snapshot().sessions, 'a');
    }).pipe(Effect.scoped),
  );

  const gatedWorkspace = Effect.fnUntraced(function* () {
    const gate = yield* Deferred.make<boolean>();
    const reading = yield* Deferred.make<boolean>();
    let armed = false;
    const s = yield* setup({
      fs: base =>
        Layer.effect(
          FileSystem,
          Effect.gen(function* () {
            const fs = yield* FileSystem;
            return {
              ...fs,
              readFileString: (path: string, encoding?: string) =>
                armed && path === WS
                  ? Deferred.succeed(reading, true).pipe(
                      Effect.andThen(Deferred.await(gate)),
                      Effect.andThen(fs.readFileString(path, encoding)),
                    )
                  : fs.readFileString(path, encoding),
            };
          }),
        ).pipe(Layer.provide(base)),
      project: WS,
    });
    return {
      ...s,
      arm: () => {
        armed = true;
      },
      gate,
      reading,
    };
  });

  it.effect('a connection lost while the workspace folders resolve never starts the load, and a retry works', () =>
    Effect.gen(function* () {
      const s = yield* gatedWorkspace();
      s.arm();
      const confirming = yield* Effect.forkChild(Effect.exit(s.confirm()));
      yield* Deferred.await(s.reading);
      assert.notProperty(s.snapshot().sessions, 'a');
      advertise(s.registry, CODEX, { ...s.capabilities });
      yield* Deferred.succeed(s.gate, true);
      assert.isTrue(Exit.isFailure(yield* Fiber.join(confirming)));
      assert.deepStrictEqual(s.loads, []);
      assert.notProperty(s.snapshot().sessions, 'a');
      assert.deepStrictEqual(s.snapshot().sessionHistory, []);
      yield* Deferred.succeed(s.release, true);
      yield* s.confirm();
      assert.deepStrictEqual(s.loads, ['a']);
      assert.strictEqual(s.snapshot().sessions.a.status, 'active');
    }).pipe(Effect.scoped),
  );

  describe('selection tracking', () => {
    const run = (
      name: string,
      move: (s: { readonly registry: AtomRegistry.AtomRegistry }) => Effect.Effect<unknown, unknown>,
      follows: boolean,
    ) => {
      it.effect(name, () =>
        Effect.gen(function* () {
          const s = yield* setup();
          yield* ensureVirtual(s.registry, { cwd: PROJ });
          const before = s.registry.get(selectedAtom);
          const confirming = yield* Effect.forkChild(s.confirm());
          yield* Deferred.await(s.started);
          yield* move(s);
          const moved = s.registry.get(selectedAtom);
          yield* Deferred.succeed(s.release, true);
          yield* Fiber.join(confirming);
          assert.strictEqual(s.snapshot().sessions.a.status, 'active');
          assert.deepStrictEqual(s.registry.get(selectedAtom), follows ? { _tag: 'Session', sessionId: 'a' } : moved);
          assert.deepStrictEqual(before, { _tag: 'Virtual' });
        }).pipe(Effect.scoped),
      );
    };

    run(
      'an edit to the same Virtual draft does not count as a move',
      s =>
        Effect.sync(() => {
          updateVirtualDraft(s.registry, s.registry.get(virtualSessionAtom)?.id, () => ({ draft: 'typing' }));
        }),
      true,
    );
    run(
      'moving away and back to Virtual counts as moved',
      s =>
        Effect.sync(() => {
          s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'x' });
          s.registry.set(selectedAtom, { _tag: 'Virtual' });
        }),
      false,
    );
    run(
      'a replaced Virtual draft counts as moved',
      s =>
        Effect.gen(function* () {
          yield* discardVirtual(s.registry);
          yield* ensureVirtual(s.registry, { cwd: PROJ });
        }),
      false,
    );
  });
});
