/** Archiving a Project Deactivates every one of its Active sessions locally; every connected instance does the same cleanup. */
import { assert, describe, it } from '@effect/vitest';
import { Effect, Fiber } from 'effect';
import { TestClock } from 'effect/testing';

import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import { hubStore } from '../host/hubStore.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { advertise, CODEX, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { handoffSourceKey, handoffSourcesAtom, updateHandoffSource } from './handoffState.atoms.ts';
import { hydrateHarnessCaches, settleHarnessSync } from './harnessHydration.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { projectsAtom } from './projectsState.atoms.ts';
import { archiveProject, archiveProjectLocally } from './sessionLifecycle.ts';

const setup = Effect.fnUntraced(function* () {
  const calls: string[] = [];
  const registry = yield* freshRegistry;
  yield* installFakeAgent(calls, { duringClose: Effect.sleep('5 millis') });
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
});
