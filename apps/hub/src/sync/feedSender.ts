/**
 * One socket's outgoing feeds. Chunks leave only while the unacknowledged encoded frames stay within budget. A feed whose queued
 * changes outgrow its backlog drops them and sends a fresh snapshot once the socket drains; a socket that stops
 * acknowledging is reported as stalled.
 */
import { FEED_CHUNK_CHARS, feedKey } from '@lib/orchestration/protocol';
import type { FeedChunkFrame, FeedRef } from '@lib/orchestration/protocol';

export type FeedLimits = {
  readonly chunkChars: number;
  readonly inFlightBytes: number;
  readonly backlogBytes: number;
  /** A socket with chunks unacknowledged this long is closed. */
  readonly stallMs: number;
};

export const DEFAULT_FEED_LIMITS: FeedLimits = {
  backlogBytes: 8 * 1024 * 1024,
  chunkChars: FEED_CHUNK_CHARS,
  inFlightBytes: 4 * 1024 * 1024,
  stallMs: 30_000,
};

type Transfer = {
  readonly payload: FeedChunkFrame['payload'];
  readonly revision: number;
  /** UTF-8 size, for the backlog. */
  readonly bytes: number;
  /** The text cut so that each part's encoded frame fits the in-flight budget. */
  readonly parts: readonly string[];
  sent: number;
};

type Queue = {
  readonly feed: FeedRef;
  /** The current value and revision, read when the snapshot is actually sent. */
  readonly current: () => { readonly revision: number; readonly state: unknown };
  transfers: Transfer[];
  needsSnapshot: boolean;
};

/** What `data` costs on the wire inside a frame: escaped and UTF-8 encoded. */
const encodedBytes = (data: string): number => Buffer.byteLength(JSON.stringify(data)) - 2;

/** At least one character per part, so a budget too small for any frame still makes progress. */
const split = (text: string, chunkChars: number, budget: number): readonly string[] => {
  const parts: string[] = [];
  for (let start = 0, end = 0; start < text.length; start = end) {
    end = Math.min(start + chunkChars, text.length);
    for (let size = encodedBytes(text.slice(start, end)); size > budget && end - start > 1;) {
      end = start + Math.max(1, Math.floor(((end - start) * budget) / size));
      size = encodedBytes(text.slice(start, end));
    }
    parts.push(text.slice(start, end));
  }
  return parts;
};

export const makeFeedSender = (limits: FeedLimits, send: (frame: FeedChunkFrame) => void) => {
  const queues = new Map<string, Queue>();
  const unacked = new Map<number, number>();
  let unackedBytes = 0;
  let waitingSince: number | undefined;
  let seq = 0;

  const transferOf = (feed: FeedRef, payload: Transfer['payload'], revision: number, value: object): Transfer => {
    const text = JSON.stringify(value);
    const widest = Number.MAX_SAFE_INTEGER;
    const envelope = Buffer.byteLength(
      JSON.stringify({
        count: widest,
        data: '',
        feed,
        index: widest,
        payload,
        revision,
        seq: widest,
        type: 'feedChunk',
      } satisfies FeedChunkFrame),
    );
    return {
      bytes: Buffer.byteLength(text),
      parts: split(text, limits.chunkChars, limits.inFlightBytes - envelope),
      payload,
      revision,
      sent: 0,
    };
  };

  const pump = (): void => {
    while (unackedBytes < limits.inFlightBytes) {
      const next = [...queues].find(([, queue]) => queue.transfers.length > 0 || queue.needsSnapshot);
      if (next === undefined) return;
      const [key, queue] = next;
      if (queue.transfers.length === 0) {
        queue.needsSnapshot = false;
        const { revision, state } = queue.current();
        queue.transfers.push(transferOf(queue.feed, 'snapshot', revision, { state }));
      }
      const [transfer] = queue.transfers;
      seq += 1;
      const frame: FeedChunkFrame = {
        count: transfer.parts.length,
        data: transfer.parts[transfer.sent],
        feed: queue.feed,
        index: transfer.sent,
        payload: transfer.payload,
        revision: transfer.revision,
        seq,
        type: 'feedChunk',
      };
      const bytes = Buffer.byteLength(JSON.stringify(frame));
      // Wait for room, keeping this feed first in line. With nothing in flight it goes regardless.
      if (unacked.size > 0 && unackedBytes + bytes > limits.inFlightBytes) return;
      unacked.set(seq, bytes);
      unackedBytes += bytes;
      waitingSince ??= performance.now();
      send(frame);
      transfer.sent += 1;
      if (transfer.sent === transfer.parts.length) queue.transfers.shift();
      // One chunk per feed in turn, so a large transcript does not starve the others.
      queues.delete(key);
      queues.set(key, queue);
    }
  };

  return {
    /** Start (or restart) a feed from a fresh snapshot, abandoning whatever was still queued. */
    subscribe: (feed: FeedRef, current: Queue['current']): void => {
      queues.set(feedKey(feed), { current, feed, needsSnapshot: true, transfers: [] });
      pump();
    },
    unsubscribe: (feed: FeedRef): void => {
      queues.delete(feedKey(feed));
    },
    changes: (key: string, revision: number, value: object): void => {
      const queue = queues.get(key);
      // The pending snapshot will already contain this revision.
      if (queue === undefined || queue.needsSnapshot) return;
      queue.transfers.push(transferOf(queue.feed, 'changes', revision, value));
      const backlog = queue.transfers.reduce(
        // A half-sent change is still held whole.
        (bytes, transfer) => bytes + (transfer.payload === 'changes' ? transfer.bytes : 0),
        0,
      );
      if (backlog > limits.backlogBytes) {
        // Finish a half-sent snapshot (else a busy feed never completes one); the next snapshot replaces every change.
        queue.transfers = queue.transfers.filter(transfer => transfer.payload === 'snapshot' && transfer.sent > 0);
        queue.needsSnapshot = true;
      }
      pump();
    },
    ack: (acked: number): void => {
      const bytes = unacked.get(acked);
      if (bytes === undefined) return;
      unacked.delete(acked);
      unackedBytes -= bytes;
      waitingSince = unacked.size === 0 ? undefined : performance.now();
      pump();
    },
    stalled: (): boolean => waitingSince !== undefined && performance.now() - waitingSince >= limits.stallMs,
  };
};

export type FeedSender = ReturnType<typeof makeFeedSender>;
