import { assert, describe, it } from '@effect/vitest';
import { Deferred, Effect, Exit, Fiber, Scope } from 'effect';

import { effortOption, modelSelectOption } from './configOptionIndexFixtures.ts';
import type { ConfigIndexEvent } from './configOptionIndexHydrate.ts';
import { mergeConfigOptionIndex } from './configOptionIndexHydrate.ts';
import type { ConfigOptionIndex } from './configProbe.ts';
import {
  BackendNotConnected,
  registerBackendConnection,
  rescanConfigOptionIndex,
  setConfigOption,
} from './sessionRpc.ts';

const LT = 'codex-acp' as const;

const indexOf = (modelIds: readonly string[]): ConfigOptionIndex => {
  const index = mergeConfigOptionIndex(undefined, {
    _tag: 'SessionNew',
    response: { configOptions: [modelSelectOption(modelIds[0], modelIds), effortOption('high')], sessionId: 'p' },
  });
  assert.isDefined(index);
  return index;
};

/** Registers a fake Backend connection for the test's scope; `setConfig` answers `session/set_config_option`. */
const connect = (
  events: ConfigIndexEvent[],
  setConfig: () => Effect.Effect<unknown, unknown> = () => Effect.succeed({}),
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* registerBackendConnection(
      LT,
      { agent: { 'session/set_config_option': setConfig } } as unknown as Parameters<
        typeof registerBackendConnection
      >[1],
      { onConfigIndexEvent: event => events.push(event), onConnectionLost: () => undefined },
    ).pipe(Scope.provide(scope));
    return scope;
  });

describe('rescanConfigOptionIndex', () => {
  it.effect('publishes the probe index as a Rescan event', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      const scope = yield* connect(events);
      const index = indexOf(['a', 'b']);

      assert.strictEqual(yield* rescanConfigOptionIndex(LT, Effect.succeed(index)), 'Rescanned');
      assert.deepStrictEqual(events, [{ _tag: 'Rescan', index }]);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect('publishes nothing when the probe fails, and a later rescan can run', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      const scope = yield* connect(events);

      assert.isTrue(Exit.isFailure(yield* Effect.exit(rescanConfigOptionIndex(LT, Effect.fail(new Error('boom'))))));
      assert.deepStrictEqual(events, []);
      assert.strictEqual(yield* rescanConfigOptionIndex(LT, Effect.succeed(indexOf(['a']))), 'Rescanned');
      assert.strictEqual(events.length, 1);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect('a second request while one is in flight is a no-op', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      const gate = yield* Deferred.make<boolean>();
      let probes = 0;
      const scope = yield* connect(events);
      const probe = Effect.gen(function* () {
        probes += 1;
        yield* Deferred.await(gate);
        return indexOf(['a']);
      });

      const first = yield* Effect.forkChild(rescanConfigOptionIndex(LT, probe));
      yield* Effect.yieldNow;
      assert.strictEqual(yield* rescanConfigOptionIndex(LT, probe), 'AlreadyRunning');
      yield* Deferred.succeed(gate, true);
      assert.strictEqual(yield* Fiber.join(first), 'Rescanned');
      assert.strictEqual(probes, 1);
      assert.strictEqual(events.length, 1);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect('drops a result whose connection was lost mid-probe', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      const gate = yield* Deferred.make<boolean>();
      const scope = yield* connect(events);

      const run = yield* Effect.forkChild(
        rescanConfigOptionIndex(LT, Deferred.await(gate).pipe(Effect.as(indexOf(['a'])))),
      );
      yield* Effect.yieldNow;
      yield* Scope.close(scope, Exit.void);
      yield* Deferred.succeed(gate, true);
      assert.instanceOf(yield* Effect.flip(Fiber.join(run)), BackendNotConnected);
      assert.deepStrictEqual(events, []);
    }),
  );

  it.effect('fails BackendNotConnected when the provider is not running', () =>
    Effect.gen(function* () {
      assert.instanceOf(
        yield* Effect.flip(rescanConfigOptionIndex(LT, Effect.succeed(indexOf(['a'])))),
        BackendNotConnected,
      );
    }),
  );

  it.effect(
    'a model pick begun before the Rescan published cannot overwrite the fresh index; later picks still report',
    () =>
      Effect.gen(function* () {
        const events: ConfigIndexEvent[] = [];
        const gate = yield* Deferred.make<boolean>();
        let calls = 0;
        const scope = yield* connect(events, () => {
          calls += 1;
          return calls === 1
            ? Deferred.await(gate).pipe(Effect.as({ configOptions: [] }))
            : Effect.succeed({ configOptions: [] });
        });
        const model = { type: 'select', value: 'old' } as const;

        const stale = yield* Effect.forkChild(setConfigOption(LT, 's1', 'model', model));
        yield* Effect.yieldNow;
        yield* rescanConfigOptionIndex(LT, Effect.succeed(indexOf(['a', 'b'])));
        yield* Deferred.succeed(gate, true);
        yield* Fiber.join(stale);
        assert.deepStrictEqual(
          events.map(event => event._tag),
          ['Rescan'],
        );

        yield* setConfigOption(LT, 's1', 'model', { type: 'select', value: 'b' });
        assert.deepStrictEqual(
          events.map(event => event._tag),
          ['Rescan', 'ModelPicked'],
        );
        yield* Scope.close(scope, Exit.void);
      }),
  );
});
