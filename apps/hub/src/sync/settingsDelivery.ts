import type { Socket as TcpSocket } from 'node:net';

import { FEED_CHUNK_CHARS, MAX_CLIENT_FRAME_BYTES } from '@lib/orchestration/protocol';
import type { PatchSettingsResult, SettingsChangedFrame } from '@lib/orchestration/protocol';
import { Effect, Queue } from 'effect';

type Snapshot = { readonly wire: string; readonly bytes: number; readonly revision: number };
const encoded = new WeakMap<SettingsChangedFrame, Snapshot>();

/** One encoding per revision, shared by all subscribers. */
const encode = (frame: SettingsChangedFrame): Snapshot => {
  const cached = encoded.get(frame);
  if (cached !== undefined) return cached;
  const wire = JSON.stringify(frame);
  const snapshot = { bytes: Buffer.byteLength(wire), revision: frame.revision, wire };
  encoded.set(frame, snapshot);
  return snapshot;
};

const frames = function* ({ bytes, revision, wire }: Snapshot) {
  if (bytes <= MAX_CLIENT_FRAME_BYTES) {
    yield wire;
    return;
  }
  // Even six escaped bytes per UTF-16 code unit fit in the WebSocket frame.
  const count = Math.ceil(wire.length / FEED_CHUNK_CHARS);
  for (let index = 0; index < count; index += 1) {
    const start = index * FEED_CHUNK_CHARS;
    yield JSON.stringify({
      count,
      data: wire.slice(start, start + FEED_CHUNK_CHARS),
      index,
      revision,
      type: 'settingsChunk',
    });
  }
};

export const awaitWritable = (socket: TcpSocket, stallMs: number) =>
  Effect.suspend(() => {
    if (socket.destroyed) return Effect.succeed(false);
    if (!socket.writableNeedDrain) return Effect.succeed(true);
    return Effect.callback<boolean>(resume => {
      const settled = function onSettlement() {
        socket.off('drain', onSettlement);
        socket.off('close', onSettlement);
        resume(Effect.succeed(!socket.destroyed));
      };
      socket.once('drain', settled);
      socket.once('close', settled);
      return Effect.sync(() => {
        socket.off('drain', settled);
        socket.off('close', settled);
      });
    }).pipe(
      Effect.timeoutOrElse({
        duration: stallMs,
        orElse: () =>
          Effect.sync(() => {
            socket.destroy();
            return false;
          }),
      }),
    );
  });

type Item =
  | { readonly type: 'snapshot'; readonly snapshot: Snapshot }
  | { readonly type: 'reply'; readonly wire: string; readonly bytes: number };

/** One ordered settings lane, independent of command and feed delivery. */
export const makeSettingsDelivery = Effect.fnUntraced(function* (
  send: (wire: string) => Effect.Effect<void>,
  disconnect: () => void,
  budget: number,
) {
  const outbox = yield* Queue.unbounded<Item>();
  let snapshotBytes = 0;
  let replyBytes = 0;
  let closed = false;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      closed = true;
    }).pipe(Effect.andThen(Queue.shutdown(outbox))),
  );
  const overflow = () => {
    closed = true;
    disconnect();
  };

  yield* Effect.gen(function* () {
    const item = yield* Queue.take(outbox);
    if (item.type === 'snapshot') {
      for (const wire of frames(item.snapshot)) {
        if (closed) break;
        yield* send(wire);
        yield* Effect.yieldNow;
      }
      snapshotBytes -= item.snapshot.bytes;
    } else {
      yield* send(item.wire);
      replyBytes -= item.bytes;
    }
  }).pipe(Effect.forever, Effect.forkScoped);

  return (frame: SettingsChangedFrame | PatchSettingsResult) => {
    if (closed) return;
    if (frame.type === 'settingsChanged') {
      const snapshot = encode(frame);
      // A single oversized revision can stream by itself, including on reconnect.
      if (snapshotBytes !== 0 && snapshotBytes + snapshot.bytes > budget) {
        overflow();
        return;
      }
      snapshotBytes += snapshot.bytes;
      Queue.offerUnsafe(outbox, { snapshot, type: 'snapshot' });
    } else {
      const wire = JSON.stringify(frame);
      const bytes = Buffer.byteLength(wire);
      if (replyBytes + bytes > budget) {
        overflow();
        return;
      }
      replyBytes += bytes;
      Queue.offerUnsafe(outbox, { bytes, type: 'reply', wire });
    }
  };
});
