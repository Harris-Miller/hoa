import { assert, describe, it } from '@effect/vitest';
import { effortOption, modelSelectOption } from '@lib/orchestration/harness/configOptionIndex.testing';
import type { ConfigIndexEvent } from '@lib/orchestration/harness/configOptionIndexHydrate';
import { mergeConfigOptionIndex } from '@lib/orchestration/harness/configOptionIndexHydrate';
import type { ConfigOptionIndex } from '@lib/orchestration/harness/configProbe';
import {
  BackendNotConnected,
  probeConfigOptionIndex,
  publishRescannedIndex,
  registerBackendConnection,
  setConfigOption,
} from '@lib/orchestration/harness/sessionRpc';
import { Deferred, Effect, Exit, Fiber, Scope } from 'effect';

import { hubMcpSessions } from './hubSessions.ts';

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
      { mcp: hubMcpSessions, onConfigIndexEvent: event => events.push(event), onConnectionLost: () => undefined },
    ).pipe(Scope.provide(scope));
    return scope;
  });

describe('probeConfigOptionIndex / publishRescannedIndex', () => {
  it.effect('the probe returns the index without publishing; publish emits a Rescan event', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      const scope = yield* connect(events);
      const index = indexOf(['a', 'b']);

      assert.deepStrictEqual(yield* probeConfigOptionIndex(LT, Effect.succeed(index)), index);
      assert.deepStrictEqual(events, []);
      yield* publishRescannedIndex(LT, index);
      assert.deepStrictEqual(events, [{ _tag: 'Rescan', index }]);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect('a failed probe fails and publishes nothing', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      const scope = yield* connect(events);
      assert.isTrue(Exit.isFailure(yield* Effect.exit(probeConfigOptionIndex(LT, Effect.fail(new Error('boom'))))));
      assert.deepStrictEqual(events, []);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect('drops a result whose connection was lost mid-probe', () =>
    Effect.gen(function* () {
      const events: ConfigIndexEvent[] = [];
      const gate = yield* Deferred.make<boolean>();
      const scope = yield* connect(events);

      const run = yield* Effect.forkChild(
        probeConfigOptionIndex(LT, Deferred.await(gate).pipe(Effect.as(indexOf(['a'])))),
      );
      yield* Effect.yieldNow;
      yield* Scope.close(scope, Exit.void);
      yield* Deferred.succeed(gate, true);
      assert.instanceOf(yield* Effect.flip(Fiber.join(run)), BackendNotConnected);
      assert.deepStrictEqual(events, []);
    }),
  );

  it.effect('fail BackendNotConnected when the provider is not running', () =>
    Effect.gen(function* () {
      assert.instanceOf(
        yield* Effect.flip(probeConfigOptionIndex(LT, Effect.succeed(indexOf(['a'])))),
        BackendNotConnected,
      );
      assert.instanceOf(yield* Effect.flip(publishRescannedIndex(LT, indexOf(['a']))), BackendNotConnected);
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

        const stale = yield* Effect.forkChild(setConfigOption(LT, 's1', 'model', { type: 'select', value: 'old' }));
        yield* Effect.yieldNow;
        yield* publishRescannedIndex(LT, indexOf(['a', 'b']));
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

  it.effect('an RPC of a released (restarted) connection never reports, even if it answers after the new publish', () =>
    Effect.gen(function* () {
      const oldEvents: ConfigIndexEvent[] = [];
      const newEvents: ConfigIndexEvent[] = [];
      const gate = yield* Deferred.make<boolean>();
      const oldScope = yield* connect(oldEvents, () => Deferred.await(gate).pipe(Effect.as({ configOptions: [] })));

      const stale = yield* Effect.forkChild(setConfigOption(LT, 's1', 'model', { type: 'select', value: 'old' }));
      yield* Effect.yieldNow;
      const newScope = yield* connect(newEvents);
      yield* Scope.close(oldScope, Exit.void);
      yield* publishRescannedIndex(LT, indexOf(['a', 'b']));
      yield* Deferred.succeed(gate, true);
      yield* Fiber.join(stale);
      assert.deepStrictEqual(oldEvents, []);
      assert.deepStrictEqual(
        newEvents.map(event => event._tag),
        ['Rescan'],
      );
      yield* Scope.close(newScope, Exit.void);
    }),
  );
});
