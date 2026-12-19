/** `reopenSelectionAfterRestart` (Provider runtime install): the still-Selected session is reopened on the new process. */
import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';

import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import { reconcileConnectionLost } from '../host/harnessStateTransitions.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { advertise, CLAUDE, freshRegistry, installFakeAgent, installFakeHub } from './fakeAgent.testing.ts';
import { BackendRestartFailed } from './harness.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { captureStateBeforeRestart, reopenSelectionAfterRestart } from './sessionReactivation.ts';
import { ensureVirtual, setVirtualLaunchTarget } from './virtualSession.atoms.ts';

const setup = Effect.fnUntraced(function* () {
  const calls: string[] = [];
  const registry = yield* freshRegistry;
  yield* installFakeHub([]);
  yield* installFakeAgent(calls, {}, CLAUDE);
  advertise(registry, CLAUDE, { agentCapabilities: { loadSession: true } });
  updateHarnessSnapshot(registry, CLAUDE, current => ({
    ...current,
    sessions: {
      a: { ...initialSessionSnapshot('a', 'active'), cwd: '/w' },
      b: { ...initialSessionSnapshot('b', 'active'), cwd: '/w' },
    },
  }));
  const statusOf = (id: string) => registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions[id]?.status;
  /** The install's stop (Connection lost marks every session inactive), then the new process is usable. */
  const stop = () => {
    updateHarnessSnapshot(registry, CLAUDE, reconcileConnectionLost);
    advertise(registry, CLAUDE, { agentCapabilities: { loadSession: true } });
  };
  return { calls, registry, statusOf, stop };
});

describe('reopenSelectionAfterRestart', () => {
  it.effect('reopens the still-selected session and leaves others inactive', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      const saved = captureStateBeforeRestart(s.registry, CLAUDE);
      s.stop();
      assert.strictEqual(s.statusOf('a'), 'inactive');
      yield* reopenSelectionAfterRestart(s.registry, CLAUDE, saved, Effect.void).pipe(Effect.provide(mockHostLayer));
      assert.strictEqual(s.statusOf('a'), 'active');
      assert.strictEqual(s.statusOf('b'), 'inactive');
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'a' });
    }).pipe(Effect.scoped),
  );

  it.effect('does not override a selection that changed during the restart', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      const saved = captureStateBeforeRestart(s.registry, CLAUDE);
      s.stop();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'b' });
      yield* reopenSelectionAfterRestart(s.registry, CLAUDE, saved, Effect.void).pipe(Effect.provide(mockHostLayer));
      assert.strictEqual(s.statusOf('a'), 'inactive');
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'b' });
    }).pipe(Effect.scoped),
  );

  it.effect('honors a session selected during the install, before the stop', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      // The user picks b while the runtime is still being activated; capture happens right before the stop.
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'b' });
      const saved = captureStateBeforeRestart(s.registry, CLAUDE);
      s.stop();
      yield* reopenSelectionAfterRestart(s.registry, CLAUDE, saved, Effect.void).pipe(Effect.provide(mockHostLayer));
      assert.strictEqual(s.statusOf('b'), 'active');
      assert.strictEqual(s.statusOf('a'), 'inactive');
    }).pipe(Effect.scoped),
  );

  it.effect('does not activate a selected session that was already inactive before the stop', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CLAUDE, reconcileConnectionLost);
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      const saved = captureStateBeforeRestart(s.registry, CLAUDE);
      assert.strictEqual(saved.activeSessionIds.size, 0);
      s.stop();
      yield* reopenSelectionAfterRestart(s.registry, CLAUDE, saved, Effect.void).pipe(Effect.provide(mockHostLayer));
      assert.strictEqual(s.statusOf('a'), 'inactive');
    }).pipe(Effect.scoped),
  );

  it.effect('captures a Bound draft even when a session is the Selected view', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      yield* ensureVirtual(s.registry, { cwd: '/w' });
      yield* setVirtualLaunchTarget(s.registry, CLAUDE);
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      const saved = captureStateBeforeRestart(s.registry, CLAUDE);
      assert.strictEqual(saved.virtual?.launchTarget, CLAUDE);
    }).pipe(Effect.scoped),
  );

  it.effect('a restart that never becomes usable keeps the session inactive and says why', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      const saved = captureStateBeforeRestart(s.registry, CLAUDE);
      s.stop();
      yield* reopenSelectionAfterRestart(
        s.registry,
        CLAUDE,
        saved,
        Effect.fail(new BackendRestartFailed({ launchTarget: CLAUDE, reason: 'timed out' })),
      ).pipe(Effect.provide(mockHostLayer));
      assert.strictEqual(s.statusOf('a'), 'inactive');
      assert.deepStrictEqual(s.registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.a?.defects, [
        { message: 'Provider restart failed: timed out' },
      ]);
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'a' });
    }).pipe(Effect.scoped),
  );
});
