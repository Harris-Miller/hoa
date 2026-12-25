import { Socket } from 'node:net';

import { assert, it } from '@effect/vitest';
import { MAX_CLIENT_FRAME_BYTES, SettingsChunkFrame } from '@lib/orchestration/protocol';
import type { SettingsChangedFrame } from '@lib/orchestration/protocol';
import { Effect, Fiber, Queue, Schema } from 'effect';
import { TestClock } from 'effect/testing';

import { makeHubState } from '../state.ts';
import { awaitWritable, makeClientDelivery } from './settingsDelivery.ts';

const decodeChunk = Schema.decodeUnknownSync(Schema.fromJsonString(SettingsChunkFrame));

const snapshot = (revision: number): SettingsChangedFrame => ({
  revision,
  settings: { hiddenCommands: ['one', 'two'] },
  type: 'settingsChanged',
});

it.effect('recovers a lagging snapshot while store replies and notifications reach healthy clients', () =>
  Effect.gen(function* () {
    const state = makeHubState();
    const socket = new Socket();
    let blocked = false;
    Object.defineProperty(socket, 'writableNeedDrain', { get: () => blocked });
    const slowFrames = yield* Queue.unbounded<string>();
    const healthyFrames = yield* Queue.unbounded<string>();
    const budget = Buffer.byteLength(JSON.stringify(snapshot(0)));
    const slow = yield* makeClientDelivery(
      wire =>
        Effect.sync(() => {
          blocked = true;
          Queue.offerUnsafe(slowFrames, wire);
        }),
      awaitWritable(socket, 100),
      () => socket.destroy(),
      budget * 4,
    );
    const healthy = yield* makeClientDelivery(
      wire => Queue.offer(healthyFrames, wire).pipe(Effect.asVoid),
      Effect.succeed(true),
      () => assert.fail('healthy client overflowed'),
      budget * 4,
    );
    state.addClient({ appSessionId: 'slow', close: Effect.void, kind: 'test', send: slow.send });
    state.addClient({ appSessionId: 'healthy', close: Effect.void, kind: 'test', send: healthy.send });

    slow.sendSettings({ ...snapshot(0), settings: { hiddenCommands: ['x'.repeat(MAX_CLIENT_FRAME_BYTES)] } });
    const first = decodeChunk(yield* Queue.take(slowFrames));
    assert.strictEqual(first.type, 'settingsChunk');
    assert.strictEqual(first.index, 0);
    const reply1 = { requestId: 'first', status: 'ok', type: 'patchSettingsResult' } as const;
    const reply2 = { requestId: 'second', status: 'ok', type: 'patchSettingsResult' } as const;
    slow.sendSettings(snapshot(1));
    slow.sendSettings(reply1);
    slow.sendSettings({ ...snapshot(2), settings: { hiddenCommands: ['x'.repeat(budget * 4)] } });
    slow.sendSettings(reply2);
    const response = { requestId: 'store', type: 'storeResponse' };
    const notification = { type: 'storeChanged' };
    healthy.send(response);
    yield* state.broadcast(notification);
    assert.strictEqual(yield* Queue.take(healthyFrames), JSON.stringify(response));
    assert.strictEqual(yield* Queue.take(healthyFrames), JSON.stringify(notification));

    yield* TestClock.adjust(99);
    assert.isFalse(socket.destroyed);
    const drain = () => {
      blocked = false;
      socket.emit('drain');
    };
    drain();
    assert.strictEqual(yield* Queue.take(slowFrames), JSON.stringify(notification));
    for (let index = 1; index < first.count; index += 1) {
      drain();
      const chunk = decodeChunk(yield* Queue.take(slowFrames));
      assert.strictEqual(chunk.revision, 0);
      assert.strictEqual(chunk.index, index);
    }
    // Another revision supersedes the oversized pending snapshot before writes resume.
    slow.sendSettings(snapshot(3));
    for (const expected of [snapshot(3), reply1, reply2]) {
      drain();
      assert.strictEqual(yield* Queue.take(slowFrames), JSON.stringify(expected));
    }
    assert.isFalse(socket.destroyed);
    socket.destroy();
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
