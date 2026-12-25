/**
 * One socket's outgoing feeds. Chunks leave only while the unacknowledged bytes are within budget. A feed whose queued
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
  readonly text: string;
  sent: number;
  offset: number;
};

type Queue = {
  readonly feed: FeedRef;
  /** The current value and revision, read when the snapshot is actually sent. */
  readonly current: () => { readonly revision: number; readonly state: unknown };
  transfers: Transfer[];
  needsSnapshot: boolean;
};

export const makeFeedSender = (limits: FeedLimits, send: (frame: FeedChunkFrame) => void) => {
  const queues = new Map<string, Queue>();
  const unacked = new Map<number, number>();
  let unackedBytes = 0;
  let waitingSince: number | undefined;
  let seq = 0;

  const transferOf = (payload: Transfer['payload'], revision: number, value: object): Transfer => ({
    offset: 0,
    payload,
    revision,
    sent: 0,
    text: JSON.stringify(value),
  });

  const pump = (): void => {
    let progressed = true;
    while (progressed && unackedBytes < limits.inFlightBytes) {
      progressed = false;
      // One chunk per feed per pass, so a large transcript does not starve the others.
      for (const queue of queues.values()) {
        if (unackedBytes >= limits.inFlightBytes) break;
        if (queue.transfers.length === 0 && queue.needsSnapshot) {
          queue.needsSnapshot = false;
          const { revision, state } = queue.current();
          queue.transfers.push(transferOf('snapshot', revision, { state }));
        }
        const [transfer] = queue.transfers;
        if (transfer !== undefined) {
          const { chunkChars } = limits;
          const data = transfer.text.slice(transfer.offset, transfer.offset + chunkChars);
          seq += 1;
          const bytes = Buffer.byteLength(data);
          unacked.set(seq, bytes);
          unackedBytes += bytes;
          waitingSince ??= Date.now();
          send({
            count: Math.ceil(transfer.text.length / chunkChars),
            data,
            feed: queue.feed,
            index: transfer.sent,
            payload: transfer.payload,
            revision: transfer.revision,
            seq,
            type: 'feedChunk',
          });
          transfer.sent += 1;
          transfer.offset += chunkChars;
          if (transfer.offset >= transfer.text.length) queue.transfers.shift();
          progressed = true;
        }
      }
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
      queue.transfers.push(transferOf('changes', revision, value));
      const backlog = queue.transfers.reduce(
        (bytes, transfer) => bytes + (transfer.sent === 0 && transfer.payload === 'changes' ? transfer.text.length : 0),
        0,
      );
      if (backlog > limits.backlogBytes) {
        // Finish what is half sent (else a busy feed never completes a snapshot), then start over.
        queue.transfers = queue.transfers.filter(transfer => transfer.sent > 0);
        queue.needsSnapshot = true;
      }
      pump();
    },
    ack: (acked: number): void => {
      const bytes = unacked.get(acked);
      if (bytes === undefined) return;
      unacked.delete(acked);
      unackedBytes -= bytes;
      waitingSince = unacked.size === 0 ? undefined : Date.now();
      pump();
    },
    stalled: (): boolean => waitingSince !== undefined && Date.now() - waitingSince >= limits.stallMs,
  };
};

export type FeedSender = ReturnType<typeof makeFeedSender>;
