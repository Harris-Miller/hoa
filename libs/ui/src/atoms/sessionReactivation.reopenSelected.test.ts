/** `reopenSelectionAfterRestart` (Provider runtime install): the still-Selected session is reopened on the new process. */
import { assert, describe, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { reconcileConnectionLost } from '@lib/orchestration/harness/harnessStateTransitions';
import { Deferred, Effect, Fiber } from 'effect';

import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { advertise, CLAUDE, freshRegistry, installFakeAgent, installFakeHub } from './fakeAgent.testing.ts';
import { BackendRestartFailed } from './harness.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import {
  captureStateBeforeRestart,
  reactivateActiveSessions,
  reopenSelectionAfterRestart,
  withSelectionReopened,
} from './sessionReactivation.ts';
import {
  ensureVirtual,
  resetVirtualOnProviderStopped,
  setVirtualLaunchTarget,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';

const wallSleep = Effect.promise(
  () =>
    new Promise<void>(resolve => {
      setTimeout(resolve, 10);
    }),
);

/** The reopen is detached: poll on wall-clock time until it lands. */
const waitFor = (check: () => boolean) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 200 && !check(); tries += 1) {
      yield* wallSleep;
    }
  });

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

  it.effect('re-reads Selection once usable: a Session selected while waiting reopens instead', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      const saved = captureStateBeforeRestart(s.registry, CLAUDE);
      s.stop();
      const usable = yield* Deferred.make<undefined>();
      const reopen = yield* reopenSelectionAfterRestart(s.registry, CLAUDE, saved, Deferred.await(usable)).pipe(
        Effect.provide(mockHostLayer),
        Effect.forkChild({ startImmediately: true }),
      );
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'b' });
      yield* Deferred.succeed(usable, undefined);
      yield* Fiber.join(reopen);
      assert.strictEqual(s.statusOf('b'), 'active');
      assert.strictEqual(s.statusOf('a'), 'inactive');
      assert.deepStrictEqual(s.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'b' });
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

  it.effect('restores the Bound draft target and Config after a successful restart', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* ensureVirtual(s.registry, { cwd: '/w' });
      yield* setVirtualLaunchTarget(s.registry, CLAUDE);
      const saved = captureStateBeforeRestart(s.registry, CLAUDE);
      // The stop drops the draft's launch target.
      resetVirtualOnProviderStopped(s.registry, CLAUDE);
      assert.strictEqual(s.registry.get(virtualSessionAtom)?.launchTarget, undefined);
      s.stop();
      yield* reopenSelectionAfterRestart(s.registry, CLAUDE, saved, Effect.void).pipe(Effect.provide(mockHostLayer));
      assert.strictEqual(s.registry.get(virtualSessionAtom)?.launchTarget, CLAUDE);
    }).pipe(Effect.scoped),
  );
});

describe('withSelectionReopened', () => {
  it.effect('captures when the wrapped stop starts and reopens the selection once the stop ends', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      yield* Effect.sync(s.stop).pipe(
        withSelectionReopened(s.registry, CLAUDE, Effect.void, () => true),
        Effect.provide(mockHostLayer),
      );
      yield* waitFor(() => s.statusOf('a') === 'active');
      assert.strictEqual(s.statusOf('a'), 'active');
      assert.strictEqual(s.statusOf('b'), 'inactive');
    }).pipe(Effect.scoped),
  );

  it.effect('reopens even when the stop fails, and still fails with the stop error', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      const error = yield* Effect.sync(s.stop).pipe(
        Effect.andThen(Effect.fail('stop failed')),
        withSelectionReopened(s.registry, CLAUDE, Effect.void, () => true),
        Effect.flip,
        Effect.provide(mockHostLayer),
      );
      assert.strictEqual(error, 'stop failed');
      yield* waitFor(() => s.statusOf('a') === 'active');
      assert.strictEqual(s.statusOf('a'), 'active');
    }).pipe(Effect.scoped),
  );

  it.effect('does not reopen when the Provider is no longer meant to run', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      yield* Effect.sync(s.stop).pipe(
        withSelectionReopened(s.registry, CLAUDE, Effect.void, () => false),
        Effect.provide(mockHostLayer),
      );
      yield* wallSleep;
      assert.strictEqual(s.statusOf('a'), 'inactive');
    }).pipe(Effect.scoped),
  );

  it.effect('returns without waiting for the new Provider to become usable', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      yield* Effect.sync(s.stop).pipe(
        withSelectionReopened(s.registry, CLAUDE, Effect.never, () => true),
        Effect.provide(mockHostLayer),
      );
      assert.strictEqual(s.statusOf('a'), 'inactive');
    }).pipe(Effect.scoped),
  );

  it.effect('waits for an in-flight Rescan: neither captures nor stops mid-restart, then reopens', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'a' });
      const gate = yield* Deferred.make<undefined>();
      // Rescan's restart: holds the reactivation lock with the sessions Deactivated, until the gate opens.
      const rescan = yield* reactivateActiveSessions(s.registry, () =>
        Deferred.await(gate).pipe(Effect.andThen(Effect.sync(s.stop))),
      ).pipe(Effect.provide(mockHostLayer), Effect.forkChild);
      yield* Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { discard: true });
      assert.strictEqual(s.statusOf('a'), 'inactive');

      let stops = 0;
      const install = yield* Effect.sync(() => {
        stops += 1;
        s.stop();
      }).pipe(
        withSelectionReopened(s.registry, CLAUDE, Effect.void, () => true),
        Effect.provide(mockHostLayer),
        Effect.forkChild,
      );
      yield* wallSleep;
      assert.strictEqual(stops, 0, 'the install stop must wait for the Rescan');

      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(rescan);
      yield* Fiber.join(install);
      assert.strictEqual(stops, 1);
      // Captured after the Rescan reactivated a: the reopen after the install stop brings it back.
      yield* waitFor(() => s.statusOf('a') === 'active');
      assert.strictEqual(s.statusOf('a'), 'active');
    }).pipe(Effect.scoped),
  );
});
