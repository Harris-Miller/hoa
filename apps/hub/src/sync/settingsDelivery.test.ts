import { Socket } from 'node:net';

import { assert, it } from '@effect/vitest';
import type { SettingsChangedFrame } from '@lib/orchestration/protocol';
import { Deferred, Effect, Fiber } from 'effect';
import { TestClock } from 'effect/testing';

import { awaitWritable, makeSettingsDelivery } from './settingsDelivery.ts';

const snapshot = (revision: number): SettingsChangedFrame => ({
  revision,
  settings: { hiddenCommands: ['one', 'two'] },
  type: 'settingsChanged',
});

it.effect('disconnects a slow settings subscriber when pending revisions exceed the byte budget', () =>
  Effect.gen(function* () {
    const entered = yield* Deferred.make<undefined>();
    const frames: string[] = [];
    let disconnected = false;
    const budget = Buffer.byteLength(JSON.stringify(snapshot(0))) * 2;
    const slow = yield* makeSettingsDelivery(
      wire =>
        Effect.gen(function* () {
          frames.push(wire);
          yield* Deferred.succeed(entered, undefined);
          yield* Effect.never;
        }),
      () => {
        disconnected = true;
      },
      budget,
    );
    slow(snapshot(0));
    yield* Deferred.await(entered);
    slow(snapshot(1));
    assert.isFalse(disconnected);
    slow(snapshot(2));
    assert.isTrue(disconnected);
    assert.deepStrictEqual(frames, [JSON.stringify(snapshot(0))]);

    const received = yield* Deferred.make<string>();
    const reconnected = yield* makeSettingsDelivery(
      wire => Deferred.succeed(received, wire).pipe(Effect.asVoid),
      () => assert.fail('reconnect overflowed'),
      budget,
    );
    reconnected(snapshot(2));
    assert.strictEqual(yield* Deferred.await(received), JSON.stringify(snapshot(2)));
  }).pipe(Effect.scoped),
);

it.effect('destroys a TCP socket whose writes stay blocked without Session feed traffic', () =>
  Effect.gen(function* () {
    const socket = new Socket();
    Object.defineProperty(socket, 'writableNeedDrain', { value: true });
    const waiting = yield* awaitWritable(socket, 100).pipe(Effect.forkChild);
    yield* TestClock.adjust(99);
    assert.isFalse(socket.destroyed);
    yield* TestClock.adjust(1);
    assert.isFalse(yield* Fiber.join(waiting));
    assert.isTrue(socket.destroyed);
    assert.strictEqual(socket.listenerCount('drain'), 0);
  }),
);
