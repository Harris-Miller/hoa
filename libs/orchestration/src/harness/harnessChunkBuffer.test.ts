import { assert, it } from '@effect/vitest';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { vi } from 'vitest';

import { initialSessionSnapshot } from './acpSessionBootstrap.ts';
import type { BackendHarnessSnapshot } from './acpSessionBootstrap.ts';
import { settleBufferedChunks, STREAM_FLUSH_WINDOW_MS } from './harnessChunkBuffer.ts';
import { makeHarnessEventFold } from './harnessEventFold.ts';
import { backendHarnessSnapshotAtom, updateHarnessSnapshot } from './harnessSnapshot.ts';
import { applyLiveSessionUpdate } from './harnessStateTransitions.ts';

const CODEX = 'codex-acp' as const;

/** A fold whose window-owned effects do nothing: only the transcript matters here. */
const makeFold = (registry: AtomRegistry.AtomRegistry) =>
  makeHarnessEventFold({
    launchTarget: CODEX,
    registry,
    runFork: () => undefined,
    hooks: {
      mcp: {
        begin: () => Effect.die('unused'),
        revokeLaunchTarget: () => Effect.void,
        revokeSession: () => Effect.void,
      },
      onConfigOptionIndexPublished: () => undefined,
      onConnectionLost: () => undefined,
      onModelsAdded: () => undefined,
      onPending: () => Effect.void,
      onUsable: () => Effect.void,
    },
  });

/** Fake timers for the test's scope, restored when the scope closes. */
const useFakeTimers = Effect.acquireRelease(
  Effect.sync(() => {
    vi.useFakeTimers();
  }),
  () =>
    Effect.sync(() => {
      vi.useRealTimers();
    }),
);

/** A linear congruential generator: a deterministic stream of numbers in [0, 1). */
const prng = (seed: number) => {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
};

const SESSIONS = ['s1', 's2'] as const;

/** A random mix of text chunks (with and without ids, messages and thoughts), non-text content and other updates. */
const randomUpdate = (random: () => number, step: number): unknown => {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
  const roll = random();
  if (roll < 0.7) {
    return {
      content: { text: `<${String(step)}>`, type: 'text' },
      sessionUpdate: pick(['agent_message_chunk', 'agent_message_chunk', 'agent_thought_chunk']),
      ...(random() < 0.4 ? { messageId: pick(['m1', 'm2', 'm3']) } : {}),
    };
  }
  if (roll < 0.78) {
    return {
      content: { text: `<meta${String(step)}>`, type: 'text' },
      _meta: { n: step },
      sessionUpdate: 'agent_message_chunk',
    };
  }
  if (roll < 0.84) {
    return { content: { type: 'image', data: 'x', mimeType: 'image/png' }, sessionUpdate: 'agent_message_chunk' };
  }
  if (roll < 0.92) {
    return {
      sessionUpdate: 'tool_call',
      status: 'pending',
      title: `tool ${String(step)}`,
      toolCallId: `t${String(step)}`,
    };
  }
  if (roll < 0.96) {
    return {
      entries: [{ content: `plan ${String(step)}`, priority: 'high', status: 'pending' }],
      sessionUpdate: 'plan',
    };
  }
  return { sessionUpdate: 'usage_update', size: 100, used: step };
};

/** Ids of anonymous items are random uuids: compare structure and text only. */
const shape = (snapshot: BackendHarnessSnapshot, sessionId: string) =>
  snapshot.sessions[sessionId]?.transcript.items.map(item =>
    item.kind === 'tool_call'
      ? { id: item.id, kind: item.kind }
      : { ...item, id: 'id' in item && item.id.length === 36 ? '#' : item.id },
  );

const seeded = (registry: AtomRegistry.AtomRegistry) => {
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessions: { s1: initialSessionSnapshot('s1', 'active'), s2: initialSessionSnapshot('s2', 'active') },
  }));
};

it.effect('coalescing never changes the transcript: random streams equal applying each update as it arrived', () =>
  Effect.gen(function* () {
    yield* useFakeTimers;
    for (let seed = 1; seed <= 40; seed += 1) {
      const random = prng(seed);
      const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), r =>
        Effect.sync(() => {
          r.dispose();
        }),
      );
      seeded(registry);
      const fold = makeFold(registry);
      let reference = registry.get(backendHarnessSnapshotAtom(CODEX));
      for (let step = 0; step < 120; step += 1) {
        const sessionId = SESSIONS[random() < 0.7 ? 0 : 1];
        const update = randomUpdate(random, step);
        fold.onSessionUpdate(sessionId, update);
        reference = applyLiveSessionUpdate(reference, sessionId, update).snapshot;
        // Sometimes time passes (a window may close mid-stream); sometimes a barrier write lands.
        if (random() < 0.15) {
          vi.advanceTimersByTime(Math.floor(random() * 2 * STREAM_FLUSH_WINDOW_MS));
        }
      }
      vi.advanceTimersByTime(STREAM_FLUSH_WINDOW_MS);
      const actual = registry.get(backendHarnessSnapshotAtom(CODEX));
      for (const sessionId of SESSIONS) {
        assert.deepStrictEqual(
          shape(actual, sessionId),
          shape(reference, sessionId),
          `seed ${String(seed)} ${sessionId}`,
        );
      }
    }
  }).pipe(Effect.scoped),
);

it.effect('settling when a mount ends publishes held text, and drops it quietly once the registry is disposed', () =>
  Effect.gen(function* () {
    yield* useFakeTimers;
    const text = (registry: AtomRegistry.AtomRegistry) =>
      registry
        .get(backendHarnessSnapshotAtom(CODEX))
        .sessions.s1?.transcript.items.map(item => 'text' in item && item.text);
    const chunk = { content: { text: 'held', type: 'text' }, sessionUpdate: 'agent_message_chunk' };
    const open = () => {
      const registry = AtomRegistry.make();
      seeded(registry);
      const fold = makeFold(registry);
      fold.onSessionUpdate('s1', chunk);
      return registry;
    };
    const stopped = open();
    settleBufferedChunks(stopped, CODEX);
    assert.deepStrictEqual(text(stopped), ['held']);
    assert.strictEqual(vi.getTimerCount(), 0);
    stopped.dispose();

    const disposed = open();
    disposed.dispose();
    settleBufferedChunks(disposed, CODEX);
    // The timer was cancelled with the buffer: nothing is left to fire later.
    assert.strictEqual(vi.getTimerCount(), 0);
    vi.advanceTimersByTime(STREAM_FLUSH_WINDOW_MS * 2);
  }).pipe(Effect.scoped),
);
