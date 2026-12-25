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

type Wire = { readonly wire: string; readonly bytes: number };
type Item =
  | { readonly type: 'snapshot'; readonly snapshot: Snapshot }
  | { readonly type: 'reply'; readonly frame: Wire };

const toWire = (message: object): Wire => {
  const wire = JSON.stringify(message);
  return { bytes: Buffer.byteLength(wire), wire };
};

/** Producers enqueue synchronously. Only this connection's writer waits for TCP. */
export const makeClientDelivery = Effect.fnUntraced(function* (
  send: (wire: string) => Effect.Effect<void>,
  writable: Effect.Effect<boolean>,
  disconnect: () => void,
  budget: number,
) {
  const wake = yield* Queue.sliding<undefined>(1);
  const controls: Wire[] = [];
  let settings: Item[] = [];
  let controlBytes = 0;
  let snapshotBytes = 0;
  let replyBytes = 0;
  let active: Generator<string> | undefined;
  let closed = false;
  const close = () => {
    closed = true;
    controls.length = 0;
    settings.length = 0;
    active = undefined;
  };
  const overflow = () => {
    close();
    disconnect();
    Queue.offerUnsafe(wake, undefined);
  };

  const nextSettingsFrame = (): string | undefined => {
    const chunk = active?.next();
    if (chunk?.done === false) return chunk.value;
    active = undefined;
    const item = settings.shift();
    if (item === undefined) return undefined;
    if (item.type === 'reply') {
      replyBytes -= item.frame.bytes;
      return item.frame.wire;
    }
    snapshotBytes -= item.snapshot.bytes;
    active = frames(item.snapshot);
    const first = active.next();
    return first.done === true ? undefined : first.value;
  };

  yield* Effect.gen(function* () {
    let preferControl = true;
    while (!closed && (yield* writable) && !closed) {
      let wire = preferControl ? undefined : nextSettingsFrame();
      preferControl = true;
      if (wire === undefined) {
        const control = controls.shift();
        if (control === undefined) {
          wire = nextSettingsFrame();
        } else {
          controlBytes -= control.bytes;
          ({ wire } = control);
          preferControl = false;
        }
      }
      if (wire === undefined) {
        yield* Queue.take(wake);
      } else {
        yield* send(wire);
        yield* Effect.yieldNow;
      }
    }
  }).pipe(Effect.forkScoped);
  yield* Effect.addFinalizer(() => Effect.sync(close));

  return {
    send: (message: object) => {
      if (closed) return;
      const frame = toWire(message);
      // Allow one large response on an empty queue, including legacy store responses.
      if (controlBytes !== 0 && controlBytes + frame.bytes > Math.max(budget, MAX_CLIENT_FRAME_BYTES)) {
        overflow();
        return;
      }
      controls.push(frame);
      controlBytes += frame.bytes;
      Queue.offerUnsafe(wake, undefined);
    },
    sendSettings: (frame: SettingsChangedFrame | PatchSettingsResult) => {
      if (closed) return;
      if (frame.type === 'settingsChanged') {
        const snapshot = encode(frame);
        const item = { snapshot, type: 'snapshot' } as const;
        if (snapshotBytes !== 0 && snapshotBytes + snapshot.bytes > budget) {
          // Keep the active revision intact. Put the latest pending snapshot before
          // every reply that depended on a superseded revision.
          const first = settings.findIndex(pending => pending.type === 'snapshot');
          settings = settings.filter(pending => pending.type === 'reply');
          settings.splice(first, 0, item);
          snapshotBytes = snapshot.bytes;
        } else {
          settings.push(item);
          snapshotBytes += snapshot.bytes;
        }
      } else {
        const reply = toWire(frame);
        if (replyBytes + reply.bytes > budget) {
          overflow();
          return;
        }
        replyBytes += reply.bytes;
        settings.push({ frame: reply, type: 'reply' });
      }
      Queue.offerUnsafe(wake, undefined);
    },
  };
});
