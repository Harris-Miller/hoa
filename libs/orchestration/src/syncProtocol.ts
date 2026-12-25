/**
 * Hub session sync over `/clients`: the frames, and the two pure halves of a feed (diffing on the Hub, assembling and
 * applying in a window). Each window receives only the feeds it subscribes to.
 *
 * A feed is one JSON document with its own revision. A transfer is one snapshot or one change set, cut into chunks
 * that each fit a WebSocket message; the client acknowledges every chunk and applies a revision only once whole.
 */
import { Option, Predicate, Schema } from 'effect';

import { ALL_AGENT_LAUNCH_TARGETS } from './harness/agentLaunchTarget.ts';
import { isSessionFeedState, isSummaryFeedState } from './syncFeeds.ts';
import type { SessionFeedState, SummaryFeedState } from './syncFeeds.ts';

/** Characters per chunk; escaped and UTF-8 encoded it stays well under the 16 MiB message cap. */
export const FEED_CHUNK_CHARS = 1024 * 1024;

/** Session ids are the Provider's own; the bound only keeps an untrusted frame from growing Hub memory. */
export const SessionKey = Schema.Struct({
  launchTarget: Schema.Literals(ALL_AGENT_LAUNCH_TARGETS),
  sessionId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024)),
});
export type SessionKey = typeof SessionKey.Type;

/** One entry per Session, whatever its launch target. */
export const sessionKey = ({ launchTarget, sessionId }: SessionKey): string =>
  JSON.stringify([launchTarget, sessionId]);

export const FeedRef = Schema.Union([
  /** Every Provider and its Session History rows. */
  Schema.Struct({ kind: Schema.Literal('summary') }),
  Schema.Struct({ kind: Schema.Literal('session'), ...SessionKey.fields }),
]);
export type FeedRef = typeof FeedRef.Type;

export const feedKey = (feed: FeedRef): string => (feed.kind === 'summary' ? 'summary' : sessionKey(feed));

export const SubscribeFrame = Schema.Struct({ feed: FeedRef, type: Schema.Literal('subscribe') });
export const UnsubscribeFrame = Schema.Struct({ feed: FeedRef, type: Schema.Literal('unsubscribe') });
export const FeedAckFrame = Schema.Struct({ seq: Schema.Number, type: Schema.Literal('feedAck') });
/** What the window shows. Selecting a Session attaches the window to it. */
export const SelectionFrame = Schema.Struct({
  selected: Schema.NullOr(SessionKey),
  type: Schema.Literal('selection'),
});

export const FeedChunkFrame = Schema.Struct({
  count: Schema.Number,
  data: Schema.String,
  feed: FeedRef,
  index: Schema.Number,
  payload: Schema.Literals(['snapshot', 'changes']),
  revision: Schema.Number,
  /** Per socket; echoed by `feedAck`. */
  seq: Schema.Number,
  type: Schema.Literal('feedChunk'),
});
export type FeedChunkFrame = typeof FeedChunkFrame.Type;

/** Sent on connect to a window the Hub remembers: the Selection to restore. */
export const WindowRestoredFrame = Schema.Struct({
  reopen: Schema.optionalKey(SessionKey),
  selected: Schema.NullOr(SessionKey),
  type: Schema.Literal('windowRestored'),
});

const FeedPath = Schema.Array(Schema.Union([Schema.String, Schema.Number]));
export const FeedOp = Schema.Union([
  Schema.Struct({ op: Schema.Literal('set'), path: FeedPath, value: Schema.Unknown }),
  /** Text added to the end of a string: how streamed text travels. */
  Schema.Struct({ op: Schema.Literal('append'), path: FeedPath, value: Schema.String }),
  Schema.Struct({ op: Schema.Literal('remove'), path: FeedPath }),
]);
export type FeedOp = typeof FeedOp.Type;

type Path = readonly (number | string)[];

/** The ops that turn `previous` into `next`. Unchanged references are skipped whole, so keep identity where possible. */
export const diffFeed = (previous: unknown, next: unknown): readonly FeedOp[] => {
  const ops: FeedOp[] = [];
  const walk = (before: unknown, after: unknown, path: Path): void => {
    if (before === after) return;
    if (typeof before === 'string' && typeof after === 'string' && before !== '' && after.startsWith(before)) {
      ops.push({ op: 'append', path, value: after.slice(before.length) });
    } else if (Array.isArray(before) && Array.isArray(after) && after.length >= before.length) {
      after.forEach((value: unknown, index) => {
        if (index < before.length) walk(before[index], value, [...path, index]);
        else ops.push({ op: 'set', path: [...path, index], value });
      });
    } else if (Predicate.isObject(before) && Predicate.isObject(after)) {
      const old = before as Record<string, unknown>;
      const current = after as Record<string, unknown>;
      for (const key of Object.keys(old)) {
        if (current[key] === undefined && old[key] !== undefined) ops.push({ op: 'remove', path: [...path, key] });
      }
      for (const [key, value] of Object.entries(current).filter(([, entry]) => entry !== undefined)) {
        if (old[key] === undefined) ops.push({ op: 'set', path: [...path, key], value });
        else walk(old[key], value, [...path, key]);
      }
    } else {
      ops.push({ op: 'set', path, value: after });
    }
  };
  walk(previous, next, []);
  return ops;
};

const applyOp = (target: unknown, op: FeedOp, depth: number): unknown => {
  if (depth === op.path.length) {
    return op.op === 'append' ? `${String(target)}${op.value}` : op.op === 'set' ? op.value : target;
  }
  const key = op.path[depth];
  const copy = (Array.isArray(target) ? [...(target as unknown[])] : { ...(target as object) }) as Record<
    number | string,
    unknown
  >;
  if (op.op === 'remove' && depth === op.path.length - 1) {
    Reflect.deleteProperty(copy, key);
  } else {
    copy[key] = applyOp(copy[key], op, depth + 1);
  }
  return copy;
};

export const applyFeedOps = (state: unknown, ops: readonly FeedOp[]): unknown =>
  ops.reduce((current, op) => applyOp(current, op, 0), state);

const decodeSnapshot = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ state: Schema.Unknown })));
const decodeChanges = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ ops: Schema.Array(FeedOp) })));

type FeedState = SessionFeedState | SummaryFeedState;

export type FeedUpdate =
  /** A whole revision was applied; the chunk's feed says which state this is. */
  | { readonly _tag: 'Applied'; readonly revision: number; readonly state: FeedState }
  /** A chunk or revision is missing or unreadable: keep showing the last state and subscribe again. */
  | { readonly _tag: 'Gap' }
  | { readonly _tag: 'Partial' };

/** A window's side of the feeds. */
export const makeFeedAssembler = () => {
  const partial = new Map<string, { readonly revision: number; readonly parts: string[] }>();
  const applied = new Map<string, { readonly revision: number; readonly state: FeedState }>();
  return {
    accept: (chunk: FeedChunkFrame): FeedUpdate => {
      const key = feedKey(chunk.feed);
      // A new transfer replaces an abandoned one.
      const held = chunk.index === 0 ? { parts: [], revision: chunk.revision } : partial.get(key);
      if (held?.parts.length !== chunk.index || held.revision !== chunk.revision) {
        partial.delete(key);
        return { _tag: 'Gap' };
      }
      const { parts } = held;
      parts.push(chunk.data);
      partial.set(key, held);
      if (parts.length < chunk.count) return { _tag: 'Partial' };
      partial.delete(key);
      const text = parts.join('');
      let next: Option.Option<unknown>;
      if (chunk.payload === 'snapshot') {
        next = Option.map(decodeSnapshot(text), snapshot => snapshot.state);
      } else {
        const last = applied.get(key);
        if (last === undefined || chunk.revision !== last.revision + 1) return { _tag: 'Gap' };
        next = Option.map(decodeChanges(text), ({ ops }) => applyFeedOps(last.state, ops));
      }
      // ponytail: the whole state is checked on every revision; check only what the ops touch if long transcripts lag.
      const isState: (value: unknown) => value is FeedState =
        chunk.feed.kind === 'summary' ? isSummaryFeedState : isSessionFeedState;
      const state = Option.getOrUndefined(next);
      if (!isState(state)) return { _tag: 'Gap' };
      applied.set(key, { revision: chunk.revision, state });
      return { _tag: 'Applied', revision: chunk.revision, state };
    },
  };
};
