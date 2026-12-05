/** Import Confirm commits only on success (ADR 0014): nothing is tracked, persisted, added as a Project or Selected while it loads. */
import { assert, describe, it } from '@effect/vitest';
import { readProjects, trackedSessionsPath } from '@lib/hoa-home';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { Deferred, Effect, Exit, Fiber, Layer } from 'effect';

import { createHostRuntime } from '../createHostRuntime.ts';
import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import { toLaunchTarget } from '../host/agentLaunchTarget.ts';
import { applyLiveSessionUpdate } from '../host/harnessStateTransitions.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { advertise, CODEX, connectFakeAgent, enableProviders, freshRegistry } from './fakeAgent.testing.ts';
import { hydrateHarnessCaches } from './harnessHydration.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { createImportSessionsAtoms, importSession } from './importSessions.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { settleTrackedSessionWrites } from './trackedSessions.ts';

const flush = Effect.gen(function* () {
  for (let i = 0; i < 20; i += 1) yield* Effect.yieldNow;
});

const listedRow = (sessionId: string, extra: Record<string, unknown> = {}) => ({
  _meta: { jetbrains: { air: { lastPromptAt: '2026-01-01T00:00:00Z' } } },
  cwd: '/proj',
  sessionId,
  title: 'Listed',
  ...extra,
});

/** An agent whose `session/load` waits on `release`, signalling `started` first; `onLoad` runs after the gate opens. */
const setup = Effect.fnUntraced(function* (options: { readonly failLoad?: boolean; readonly listed?: object } = {}) {
  const store = new Map<string, MapFsEntry>();
  const layer = Layer.mergeAll(mockHostLayer, mapFsTestServices(store));
  const registry = yield* freshRegistry;
  enableProviders(registry, [CODEX]);
  registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: '/proj' });
  const atoms = createImportSessionsAtoms(createHostRuntime(layer));
  const started = yield* Deferred.make<boolean>();
  const release = yield* Deferred.make<boolean>();
  const loads: string[] = [];
  yield* connectFakeAgent(CODEX, {
    agent: {
      'session/list': () => Effect.succeed({ sessions: [options.listed ?? listedRow('a')] }),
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
  const unsubscribe = yield* hydrateHarnessCaches(registry).pipe(Effect.provide(layer));
  yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
  yield* runAtomFn(registry, atoms.openImportAtomFn, '/proj');
  const snapshot = () => registry.get(backendHarnessSnapshotAtom(CODEX));
  const settle = Effect.gen(function* () {
    yield* flush;
    yield* Effect.promise(settleTrackedSessionWrites);
    yield* flush;
  });
  const onDisk = Effect.gen(function* () {
    yield* settle;
    const path = yield* trackedSessionsPath(toLaunchTarget(CODEX)).pipe(Effect.provide(layer));
    const entry = store.get(path);
    return entry?.kind === 'file' ? entry.content : '';
  });
  const projects = readProjects().pipe(Effect.provide(layer));
  const confirm = (sessionId = 'a') =>
    importSession(registry, { launchTarget: CODEX, sessionId }).pipe(Effect.provide(layer));
  return { atoms, capabilities, confirm, layer, loads, onDisk, projects, registry, release, snapshot, started };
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
      assert.deepStrictEqual((yield* s.projects).projects, []);
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'other' });

      yield* Deferred.succeed(s.release, true);
      yield* Fiber.join(confirming);
      assert.deepStrictEqual(
        s.snapshot().sessionHistory.map(entry => entry.sessionId),
        ['a'],
      );
      assert.strictEqual(s.snapshot().sessions.a.status, 'active');
      assert.include(yield* s.onDisk, '"a"');
      assert.deepStrictEqual((yield* s.projects).projects, ['/proj']);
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
      assert.notProperty(s.snapshot().sessions, 'a');
      assert.notInclude(yield* s.onDisk, '"a"');
      assert.deepStrictEqual((yield* s.projects).projects, []);
    }).pipe(Effect.scoped),
  );

  it.effect('a row that appears independently while loading survives untouched', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const confirming = yield* Effect.forkChild(s.confirm());
      yield* Deferred.await(s.started);
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: '/proj', sessionId: 'a', title: 'Mine' }],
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
        sessionHistory: [{ archived: true, cwd: '/proj', sessionId: 'a', title: 'Mine' }],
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
});
