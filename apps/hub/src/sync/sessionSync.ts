/**
 * Session sync over `/clients`: the feeds and which windows hold which Sessions. A window is identified by its Window ID,
 * which outlives a socket: its attachments are dropped only once no socket of it has been back for the grace period.
 */
import { diffFeed, feedKey } from '@lib/orchestration/protocol';
import type { ClientMessage, FeedChunkFrame, FeedRef, SessionKey } from '@lib/orchestration/protocol';
import { Duration, Effect, Fiber, FiberSet, Schedule } from 'effect';
import type { Scope } from 'effect';

import { sessionKey } from '../harness.ts';
import type { HubHarness } from '../harness.ts';
import { DEFAULT_FEED_LIMITS, makeFeedSender } from './feedSender.ts';
import type { FeedLimits, FeedSender } from './feedSender.ts';
import { feedSources, feedView } from './projections.ts';

export type SyncMessage = Extract<ClientMessage, { type: 'feedAck' | 'selection' | 'subscribe' | 'unsubscribe' }>;

export type SessionSyncOptions = {
  /** How long a disconnected window keeps its attachments. */
  readonly attachmentGrace?: Duration.Input;
  readonly feedLimits?: Partial<FeedLimits>;
};

type Feed = { readonly ref: FeedRef; revision: number; state: unknown };

type Socket = {
  readonly sender: FeedSender;
  readonly windowId: string | undefined;
  readonly feeds: Set<string>;
};

type Window = {
  readonly sockets: Set<Socket>;
  readonly attached: Map<string, SessionKey>;
  selected: SessionKey | null;
  expiry: Fiber.Fiber<void> | undefined;
};

export const makeSessionSync = Effect.fnUntraced(function* (
  harness: HubHarness,
  options: SessionSyncOptions = {},
): Effect.fn.Return<SessionSync, never, Scope.Scope> {
  const grace = Duration.fromInputUnsafe(options.attachmentGrace ?? '5 seconds');
  const limits = { ...DEFAULT_FEED_LIMITS, ...options.feedLimits };
  const fork = yield* FiberSet.makeRuntime();
  const feeds = new Map<string, Feed>();
  const sockets = new Set<Socket>();
  const windows = new Map<string, Window>();

  /** Bring a feed up to date: a change of content is one new revision, sent to its subscribers. */
  const refresh = (key: string, feed: Feed): void => {
    const state = feedView(harness.registry, feed.ref);
    const ops = diffFeed(feed.state, state);
    if (ops.length === 0) return;
    feed.state = state;
    feed.revision += 1;
    for (const socket of sockets) {
      if (socket.feeds.has(key)) socket.sender.changes(key, feed.revision, { ops });
    }
  };

  const refreshWatched = (): void => {
    const watched = new Set([...sockets].flatMap(socket => [...socket.feeds]));
    for (const key of watched) {
      const feed = feeds.get(key);
      if (feed !== undefined) refresh(key, feed);
    }
  };
  for (const source of feedSources) {
    const unsubscribe = harness.registry.subscribe(source, refreshWatched);
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
  }

  const subscribe = (socket: Socket, ref: FeedRef): void => {
    const key = feedKey(ref);
    let feed = feeds.get(key);
    // Read and follow in one synchronous step: no change can fall between the snapshot and the changes after it.
    if (feed === undefined) {
      feed = { ref, revision: 1, state: feedView(harness.registry, ref) };
      feeds.set(key, feed);
    } else {
      refresh(key, feed);
    }
    socket.feeds.add(key);
    const current = feed;
    socket.sender.subscribe(ref, () => ({ revision: current.revision, state: current.state }));
  };

  /** Close the Sessions no remaining window holds, directly or through a member of the same tree. */
  const expire = (window: Window) =>
    Effect.suspend(() => {
      const mine = [...window.attached.values()];
      window.attached.clear();
      const held = new Set(
        [...windows.values()].flatMap(other =>
          [...other.attached.values()].map(ref => sessionKey(harness.rootOf(ref))),
        ),
      );
      const orphans = new Map(
        mine.map(ref => {
          const root = harness.rootOf(ref);
          return [sessionKey(root), root] as const;
        }),
      );
      return Effect.forEach(
        [...orphans].filter(([key]) => !held.has(key)),
        ([, root]) => harness.releaseTree(root),
        { concurrency: 'unbounded', discard: true },
      );
    });

  const windowOf = (windowId: string): Window => {
    let window = windows.get(windowId);
    if (window === undefined) {
      window = { attached: new Map(), expiry: undefined, selected: null, sockets: new Set() };
      windows.set(windowId, window);
    }
    return window;
  };

  return {
    connect: ({ close, send, windowId }) =>
      Effect.gen(function* () {
        const socket: Socket = {
          feeds: new Set(),
          sender: makeFeedSender(limits, send),
          windowId,
        };
        sockets.add(socket);
        if (windowId !== undefined) {
          const known = windows.has(windowId);
          const window = windowOf(windowId);
          window.sockets.add(socket);
          const { expiry } = window;
          window.expiry = undefined;
          if (expiry !== undefined) yield* Fiber.interrupt(expiry);
          if (known) send({ selected: window.selected, type: 'windowRestored' });
        }
        const watchdog = fork(
          Effect.suspend(() => (socket.sender.stalled() ? close : Effect.void)).pipe(
            Effect.repeat(Schedule.spaced(Duration.millis(Math.max(10, limits.stallMs / 4)))),
            Effect.asVoid,
          ),
        );

        return {
          handle: (message: SyncMessage): void => {
            switch (message.type) {
              case 'subscribe': {
                subscribe(socket, message.feed);
                return;
              }
              case 'unsubscribe': {
                socket.feeds.delete(feedKey(message.feed));
                socket.sender.unsubscribe(message.feed);
                return;
              }
              case 'feedAck': {
                socket.sender.ack(message.seq);
                return;
              }
              case 'selection': {
                if (windowId === undefined) return;
                const window = windowOf(windowId);
                window.selected = message.selected;
                // Switching chats keeps the earlier attachments.
                if (message.selected !== null) window.attached.set(sessionKey(message.selected), message.selected);
              }
            }
          },
          disconnect: Effect.gen(function* () {
            sockets.delete(socket);
            yield* Fiber.interrupt(watchdog);
            if (windowId === undefined) return;
            const window = windowOf(windowId);
            // A stale socket closing after its replacement connected leaves the window as it is.
            window.sockets.delete(socket);
            if (window.sockets.size === 0) {
              window.expiry = fork(Effect.sleep(grace).pipe(Effect.andThen(expire(window))));
            }
          }),
        };
      }),
  };
});

export type SessionSync = {
  readonly connect: (socket: {
    readonly close: Effect.Effect<void>;
    readonly send: (
      frame: FeedChunkFrame | { readonly selected: SessionKey | null; readonly type: 'windowRestored' },
    ) => void;
    readonly windowId: string | undefined;
  }) => Effect.Effect<{
    readonly disconnect: Effect.Effect<void>;
    readonly handle: (message: SyncMessage) => void;
  }>;
};
