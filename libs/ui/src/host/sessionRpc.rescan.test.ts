import { assert, describe, it } from '@effect/vitest';
import { Deferred, Effect, Exit, Fiber, Scope } from 'effect';
import { layerNoop } from 'effect/FileSystem';

import { effortOption, modelSelectOption } from './configOptionIndexFixtures.ts';
import type { ConfigIndexEvent } from './configOptionIndexHydrate.ts';
import { BackendNotConnected, registerBackendConnection, rescanConfigOptionIndex } from './sessionRpc.ts';

const LT = 'codex-acp' as const;

const probeServices = layerNoop({
  makeTempDirectory: () => Effect.succeed('/tmp/hoa-rescan-test'),
  remove: () => Effect.void,
});

const response = (modelIds: readonly string[]) => ({
  configOptions: [modelSelectOption(modelIds[0], modelIds), effortOption('high')],
  sessionId: 'probe-1',
});

const connect = (session: () => Effect.Effect<unknown, unknown>, events: ConfigIndexEvent[], calls: string[] = []) =>
  registerBackendConnection(
    LT,
    {
      agent: {
        'session/close': () => Effect.sync(() => calls.push('close')),
        'session/delete': () => Effect.sync(() => calls.push('delete')),
        'session/new': session,
      },
    } as unknown as Parameters<typeof registerBackendConnection>[1],
    { onConfigIndexEvent: event => events.push(event), onConnectionLost: () => undefined },
  );

describe('rescanConfigOptionIndex', () => {
  it.effect('publishes a fresh probe index and cleans up the probe session', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      const calls: string[] = [];
      const scope = yield* Scope.make();
      yield* connect(() => Effect.succeed(response(['a', 'b'])), events, calls).pipe(Scope.provide(scope));

      assert.strictEqual(yield* rescanConfigOptionIndex(LT), 'Rescanned');
      assert.deepStrictEqual(calls, ['close', 'delete']);
      assert.strictEqual(events.length, 1);
      const [event] = events;
      assert.strictEqual(event._tag, 'Rescan');
      assert.deepStrictEqual(event._tag === 'Rescan' ? Object.keys(event.index.byModel) : [], ['a']);
      yield* Scope.close(scope, Exit.void);
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect('publishes nothing when the probe fails, and a later rescan can run', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      let fail = true;
      const scope = yield* Scope.make();
      yield* connect(() => (fail ? Effect.fail(new Error('boom')) : Effect.succeed(response(['a']))), events).pipe(
        Scope.provide(scope),
      );

      assert.isTrue(Exit.isFailure(yield* Effect.exit(rescanConfigOptionIndex(LT))));
      assert.deepStrictEqual(events, []);
      fail = false;
      assert.strictEqual(yield* rescanConfigOptionIndex(LT), 'Rescanned');
      assert.strictEqual(events.length, 1);
      yield* Scope.close(scope, Exit.void);
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect('a second request while one is in flight is a no-op', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      const gate = yield* Deferred.make();
      let probes = 0;
      const scope = yield* Scope.make();
      yield* connect(
        () =>
          Effect.gen(function* () {
            probes += 1;
            yield* Deferred.await(gate);
            return response(['a']);
          }),
        events,
      ).pipe(Scope.provide(scope));

      const first = yield* Effect.forkChild(rescanConfigOptionIndex(LT));
      yield* Effect.yieldNow;
      assert.strictEqual(yield* rescanConfigOptionIndex(LT), 'AlreadyRunning');
      yield* Deferred.succeed(gate, true);
      assert.strictEqual(yield* Fiber.join(first), 'Rescanned');
      assert.strictEqual(probes, 1);
      assert.strictEqual(events.length, 1);
      yield* Scope.close(scope, Exit.void);
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect('drops a result whose connection was lost mid-probe', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      const gate = yield* Deferred.make();
      const scope = yield* Scope.make();
      yield* connect(() => Deferred.await(gate).pipe(Effect.as(response(['a']))), events).pipe(Scope.provide(scope));

      const run = yield* Effect.forkChild(rescanConfigOptionIndex(LT));
      yield* Effect.yieldNow;
      yield* Scope.close(scope, Exit.void);
      yield* Deferred.succeed(gate, true);
      const error = yield* Effect.flip(Fiber.join(run));
      assert.instanceOf(error, BackendNotConnected);
      assert.deepStrictEqual(events, []);
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect('fails BackendNotConnected when the provider is not running', () =>
    Effect.gen(function* () {
      assert.instanceOf(yield* Effect.flip(rescanConfigOptionIndex(LT)), BackendNotConnected);
    }).pipe(Effect.provide(probeServices)),
  );
});
