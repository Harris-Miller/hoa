/** The interface of the tracked-sessions module: writes behind `afterTrackedWrites`, and pins behind the same queue. */
import { assert, describe, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { replaceSessionHistory } from '@lib/orchestration/harness/harnessStateTransitions';
import { Effect } from 'effect';

import { CODEX, freshRegistry } from '../fakeAgent.testing.ts';
import { hubRows, seedHub } from '../hubProjects.testing.ts';
import { mockHostLayer } from '../mockHostLayer.testing.ts';
import { pinnedSessionsAtom, pinsLoadedAtom } from '../pinsState.atoms.ts';
import {
  afterTrackedWrites,
  hydrateTrackedSessions,
  pinTracked,
  settleTrackedSessionWrites,
  startTrackedSessions,
  unpinTracked,
} from './index.ts';

const setup = Effect.fnUntraced(function* (options: { readonly persist: boolean } = { persist: true }) {
  const registry = yield* freshRegistry;
  const { projects } = yield* seedHub(registry, ['/a']);
  const [project] = projects;
  const stop = options.persist ? yield* startTrackedSessions(registry, CODEX) : undefined;
  yield* Effect.addFinalizer(() =>
    Effect.promise(settleTrackedSessionWrites).pipe(Effect.andThen(Effect.sync(() => stop?.()))),
  );
  yield* hydrateTrackedSessions(registry, CODEX).pipe(Effect.provide(mockHostLayer));
  const addLocal = (sessionId: string) => {
    updateHarnessSnapshot(registry, CODEX, current =>
      replaceSessionHistory(current, [
        ...current.sessionHistory,
        { cwd: '/a', projectId: project?.id, sessionId, updatedAt: '2026-01-01T00:00:00.000Z' },
      ]),
    );
  };
  return { addLocal, registry };
});

describe('afterTrackedWrites', () => {
  it.effect('writes a locally added Session History row to the hub without the persister running', () =>
    Effect.gen(function* () {
      const s = yield* setup({ persist: false });
      s.addLocal('s1');
      assert.deepStrictEqual(yield* hubRows(CODEX), []);
      yield* afterTrackedWrites(s.registry, CODEX);
      assert.deepStrictEqual(
        (yield* hubRows(CODEX)).map(row => row.sessionId),
        ['s1'],
      );
    }).pipe(Effect.scoped),
  );
});

describe('pinTracked / unpinTracked', () => {
  it.effect('keep the hub pin and the pinned sessions state in agreement, behind queued writes', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      assert.strictEqual(s.registry.get(pinsLoadedAtom(CODEX)), true);
      // The row is only queued for writing: the pin runs behind that write, so the hub knows the row by then.
      s.addLocal('s1');
      yield* pinTracked(s.registry, CODEX, 's1');
      const [pinned] = yield* hubRows(CODEX);
      assert.notStrictEqual(pinned?.pinnedAt, null);
      assert.deepStrictEqual(
        s.registry.get(pinnedSessionsAtom(CODEX)).map(pin => pin.sessionId),
        ['s1'],
      );

      yield* unpinTracked(s.registry, CODEX, ['s1']);
      const [unpinned] = yield* hubRows(CODEX);
      assert.strictEqual(unpinned?.pinnedAt, null);
      assert.deepStrictEqual(s.registry.get(pinnedSessionsAtom(CODEX)), []);
    }).pipe(Effect.scoped),
  );
});
