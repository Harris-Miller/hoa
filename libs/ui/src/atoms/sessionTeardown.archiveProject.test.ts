/** Project archive cleanup in the window and compatibility with the local Harness. */
import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Deferred, Effect, Fiber, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { TestClock } from 'effect/testing';
import { vi } from 'vitest';

import { createHostRuntime } from '../createHostRuntime.ts';
import { hubControlAtom, hubSessionModeAtom } from '../host/hubControl.ts';
import { hubStore } from '../host/hubStore.ts';
import { ARCHIVE_CLEANUP_RETRY_MS, makeArchivedProjectCleanup } from './archivedProjectCleanup.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { advertise, CODEX, freshRegistry, installFakeAgent, setPhase } from './fakeAgent.testing.ts';
import { handoffSourceKey, handoffSourcesAtom, updateHandoffSource } from './handoffState.atoms.ts';
import { hydrateHarnessCaches, settleHarnessSync } from './harnessHydration.ts';
import { seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { projectMembershipAtom } from './projects.atoms.ts';
import { projectsAtom } from './projectsState.atoms.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';
import { archiveProject, archiveProjectLocally } from './sessionTeardown.ts';
import {
  editVirtual,
  ensureVirtual,
  sendVirtual,
  setVirtualLaunchTarget,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';

const setup = Effect.fnUntraced(function* (agentOptions: { readonly failClose?: boolean } = {}) {
  const calls: string[] = [];
  const registry = yield* freshRegistry;
  yield* installFakeAgent(calls, { duringClose: Effect.sleep('5 millis'), ...agentOptions });
  advertise(registry, CODEX, { agentCapabilities: { sessionCapabilities: { close: {} } } });
  const { hub, projects } = yield* seedHub(registry, ['/proj', '/keep']);
  const [proj, keep] = projects;
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessionHistory: [
      { cwd: '/proj', projectId: proj.id, sessionId: 'a' },
      { cwd: '/proj', projectId: proj.id, sessionId: 'b' },
      { cwd: '/keep', projectId: keep.id, sessionId: 'kept' },
    ],
    sessions: {
      a: { ...initialSessionSnapshot('a', 'active'), cwd: '/proj' },
      b: { ...initialSessionSnapshot('b', 'active'), cwd: '/proj' },
      kept: { ...initialSessionSnapshot('kept', 'active'), cwd: '/keep' },
    },
  }));
  const status = (sessionId: string) => registry.get(backendHarnessSnapshotAtom(CODEX)).sessions[sessionId]?.status;
  const archive = archiveProject(registry, proj.id);
  return { archive, calls, hub, keep, proj, registry, status };
});

describe('Archiving a Project', () => {
  it.effect('Deactivates every Active session of the Project, not only the last one, and archives it in the hub', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const archiving = yield* Effect.forkChild(s.archive);
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(archiving);
      assert.sameMembers(s.calls, ['close:a', 'close:b']);
      assert.strictEqual(s.status('a'), 'inactive');
      assert.strictEqual(s.status('b'), 'inactive');
      assert.strictEqual(s.status('kept'), 'active');
      const listed = yield* hubStore.listProjects({});
      assert.isNotNull(listed.find(project => project.id === s.proj.id)?.archivedAt);
      assert.isNull(listed.find(project => project.id === s.keep.id)?.archivedAt);
      // Its rows leave Session History; the others stay.
      assert.deepStrictEqual(
        s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.map(row => row.sessionId),
        ['kept'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('clears the window state while the Hub owns session deactivation', () =>
    Effect.gen(function* () {
      const { registry, proj, status, calls } = yield* setup();
      registry.set(hubSessionModeAtom, true);
      registry.set(hubControlAtom, {
        command: () => Effect.die('Unexpected Hub command during window archive cleanup'),
        instance: Symbol('Hub'),
        patchSettings: () => Effect.succeed(undefined),
        select: () => Effect.void,
        subscribe: () => Effect.void,
        unsubscribe: () => Effect.void,
      });
      yield* ensureVirtual(registry);
      yield* editVirtual(registry, { draft: 'Project draft', projectId: proj.id });
      registry.set(selectedAtom, { _tag: 'Session', launchTarget: CODEX, sessionId: 'a' });
      yield* archiveProjectLocally(registry, proj.id);
      assert.isEmpty(calls);
      assert.strictEqual(status('a'), 'active');
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Virtual' });
      assert.strictEqual(registry.get(virtualSessionAtom)?.draft, '');
    }).pipe(Effect.scoped),
  );

  it.effect('retries window cleanup when a First Send to an archived Project settles with a Bound session', () =>
    Effect.gen(function* () {
      const { registry, proj } = yield* setup();
      registry.set(hubSessionModeAtom, true);
      setPhase(registry, CODEX, 'connecting');
      yield* ensureVirtual(registry, { cwd: resolve('project') });
      yield* setVirtualLaunchTarget(registry, CODEX);
      yield* editVirtual(registry, { draft: 'In flight', projectId: proj.id });
      const started = Deferred.makeUnsafe<undefined>();
      const refuse = Deferred.makeUnsafe<undefined>();
      const rerun = Deferred.makeUnsafe<undefined>();
      const released = Deferred.makeUnsafe<string>();
      registry.set(hubControlAtom, {
        command: command => {
          if (command.op === 'firstSend') {
            return Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(refuse)),
              Effect.as({
                commandId: 'first',
                session: { launchTarget: CODEX, sessionId: 'bound' },
                status: 'failed',
                type: 'commandResult',
              } as const),
            );
          }
          assert.strictEqual(command.op, 'releaseBound');
          if (command.op !== 'releaseBound') return Effect.die('Unexpected Hub command');
          return Deferred.succeed(released, command.input.sessionId).pipe(
            Effect.as({
              commandId: 'release',
              status: 'ok',
              type: 'commandResult',
            } as const),
          );
        },
        instance: Symbol('Hub'),
        patchSettings: () => Effect.succeed(undefined),
        select: () => Effect.void,
        subscribe: () => Effect.void,
        unsubscribe: () => Effect.void,
      });
      const send = yield* sendVirtual(registry, () => Effect.die('Unexpected local prompt')).pipe(Effect.forkChild);
      yield* Deferred.await(started);
      const archived = yield* hubStore.archiveProject({ id: proj.id });
      const projects = registry.get(projectsAtom).map(project => (project.id === proj.id ? archived : project));
      registry.set(projectsAtom, projects);
      const cleanup = makeArchivedProjectCleanup(registry, () => {
        Deferred.doneUnsafe(rerun, Effect.succeed(undefined));
      });
      yield* Effect.acquireRelease(Effect.sync(cleanup.start), stop => Effect.sync(stop));
      assert.isFalse(yield* cleanup.run(projects));
      assert.strictEqual(registry.get(virtualSessionAtom)?.draft, 'In flight');
      yield* Deferred.succeed(refuse, undefined);
      yield* Fiber.join(send);
      yield* Deferred.await(rerun);
      assert.isTrue(yield* cleanup.run(projects));
      assert.strictEqual(yield* Deferred.await(released), 'bound');
      assert.isNull(registry.get(virtualSessionAtom));
    }).pipe(Effect.scoped, Effect.provide(mockHostLayer)),
  );

  it.effect('drops the saved Handoff retry and archive offer of its sources, and only those', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const offer = (projectId: string) => () => ({ archiveOffer: true, projectId });
      updateHandoffSource(s.registry, handoffSourceKey(CODEX, 'a'), offer(s.proj.id));
      updateHandoffSource(s.registry, handoffSourceKey(CODEX, 'kept'), offer(s.keep.id));
      const archiving = yield* Effect.forkChild(s.archive);
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(archiving);
      assert.deepStrictEqual(Object.keys(s.registry.get(handoffSourcesAtom)), [handoffSourceKey(CODEX, 'kept')]);
    }).pipe(Effect.scoped),
  );

  it.effect("another instance's archive reaches this one as a notification and runs the same local cleanup", () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(mockHostLayer));
      yield* Effect.promise(settleHarnessSync);
      // The other window archives it in the hub; this window only hears about it.
      const archiving = yield* Effect.forkChild(
        hubStore.archiveProject({ id: s.proj.id }).pipe(Effect.andThen(Effect.promise(settleHarnessSync))),
      );
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(archiving);
      assert.sameMembers(s.calls, ['close:a', 'close:b']);
      assert.strictEqual(s.status('a'), 'inactive');
      assert.strictEqual(s.status('kept'), 'active');
      assert.isNotNull(s.registry.get(projectsAtom).find(project => project.id === s.proj.id)?.archivedAt);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('an archive missed while disconnected is cleaned up after the reconnect', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(mockHostLayer));
      yield* Effect.promise(settleHarnessSync);
      const reconnecting = yield* Effect.forkChild(
        hubStore
          .archiveProject({ id: s.proj.id })
          .pipe(Effect.andThen(s.hub.reconnect), Effect.andThen(Effect.promise(settleHarnessSync))),
      );
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(reconnecting);
      assert.strictEqual(s.status('a'), 'inactive');
      assert.strictEqual(s.status('b'), 'inactive');
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('the local cleanup alone leaves the hub untouched and is idempotent', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const cleaning = yield* Effect.forkChild(
        archiveProjectLocally(s.registry, s.proj.id).pipe(Effect.andThen(archiveProjectLocally(s.registry, s.proj.id))),
      );
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(cleaning);
      assert.isNull((yield* hubStore.listProjects({})).find(project => project.id === s.proj.id)?.archivedAt);
      assert.strictEqual(s.status('a'), 'inactive');
    }).pipe(Effect.scoped),
  );

  it.effect('a failed Deactivate keeps the rows that find the session, and the reconnect retries the cleanup', () =>
    Effect.gen(function* () {
      const s = yield* setup({ failClose: true });
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(mockHostLayer));
      yield* Effect.promise(settleHarnessSync);
      const archiving = yield* Effect.forkChild(
        hubStore.archiveProject({ id: s.proj.id }).pipe(Effect.andThen(Effect.promise(settleHarnessSync))),
      );
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(archiving);
      const rows = () => s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.map(row => row.sessionId);
      // The session is still Active on the agent: its row stays, so it stays known to belong to the archived Project.
      assert.includeMembers(rows(), ['a', 'b']);
      assert.notStrictEqual(s.status('a'), 'inactive');
      // The agent works again; the reconnect runs the cleanup again (it was not marked done).
      yield* installFakeAgent(s.calls, { duringClose: Effect.sleep('5 millis') });
      const reconnecting = yield* Effect.forkChild(
        s.hub.reconnect.pipe(Effect.andThen(Effect.promise(settleHarnessSync))),
      );
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(reconnecting);
      assert.strictEqual(s.status('a'), 'inactive');
      assert.strictEqual(s.status('b'), 'inactive');
      assert.deepStrictEqual(rows(), ['kept']);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('a failed Deactivate is retried after a pause, without a reconnect', () =>
    Effect.gen(function* () {
      const s = yield* setup({ failClose: true });
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(mockHostLayer));
      yield* Effect.promise(settleHarnessSync);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          vi.useRealTimers();
        }),
      );
      const archiving = yield* Effect.forkChild(
        hubStore.archiveProject({ id: s.proj.id }).pipe(Effect.andThen(Effect.promise(settleHarnessSync))),
      );
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(archiving);
      assert.notStrictEqual(s.status('a'), 'inactive');
      yield* installFakeAgent(s.calls, { duringClose: Effect.sleep('5 millis') });
      const retrying = yield* Effect.forkChild(
        Effect.sync(() => vi.advanceTimersByTime(ARCHIVE_CLEANUP_RETRY_MS)).pipe(
          Effect.andThen(Effect.promise(settleHarnessSync)),
        ),
      );
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(retrying);
      assert.strictEqual(s.status('a'), 'inactive');
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('a session activated in an archived Project after its cleanup is Deactivated too', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(mockHostLayer));
      yield* Effect.promise(settleHarnessSync);
      const archiving = yield* Effect.forkChild(
        hubStore.archiveProject({ id: s.proj.id }).pipe(Effect.andThen(Effect.promise(settleHarnessSync))),
      );
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(archiving);
      // An activation that was already running finishes after the cleanup.
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [...current.sessionHistory, { cwd: '/proj', projectId: s.proj.id, sessionId: 'late' }],
        sessions: { ...current.sessions, late: { ...initialSessionSnapshot('late', 'active'), cwd: '/proj' } },
      }));
      const cleaning = yield* Effect.forkChild(Effect.promise(settleHarnessSync));
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(cleaning);
      assert.include(s.calls, 'close:late');
      assert.strictEqual(s.status('late'), 'inactive');
      assert.deepStrictEqual(
        s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.map(row => row.sessionId),
        ['kept'],
      );
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('an activation still reading its Workspace file when the Project is archived never starts', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const WS = '/proj/app.code-workspace';
      advertise(s.registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} } } });
      const reading = yield* Deferred.make<boolean>();
      const gate = yield* Deferred.make<boolean>();
      const layer = Layer.merge(
        mockHostLayer,
        layerNoop({
          readFileString: () =>
            Deferred.succeed(reading, true).pipe(
              Effect.andThen(Deferred.await(gate)),
              Effect.as('{"folders":[{"path":"/proj"},{"path":"/extra"}]}'),
            ),
        }),
      );
      const atoms = createSessionLifecycleAtoms(createHostRuntime(layer));
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [
          ...current.sessionHistory,
          { cwd: '/proj', projectId: s.proj.id, sessionId: 'idle', workspaceFile: WS },
        ],
      }));
      // The activation read its History row, then waits on the Workspace file; the Project is archived meanwhile.
      const activating = yield* Effect.forkChild(
        runAtomFn(s.registry, atoms.activateSessionAtomFn, { launchTarget: CODEX, sessionId: 'idle' }),
      );
      yield* Deferred.await(reading);
      const archiving = yield* Effect.forkChild(s.archive);
      yield* TestClock.adjust('1 second');
      yield* Fiber.join(archiving);
      yield* Deferred.succeed(gate, true);
      yield* Fiber.join(activating);
      const snapshot = s.registry.get(backendHarnessSnapshotAtom(CODEX));
      assert.notInclude(s.calls, 'load:idle');
      assert.notInclude(['active', 'activating'], snapshot.sessions.idle?.status);
      assert.isFalse(snapshot.sessionHistory.some(row => row.sessionId === 'idle'));
      assert.deepStrictEqual(s.registry.get(projectMembershipAtom(s.proj.id)).activeSessions, []);
    }).pipe(Effect.scoped),
  );
});
