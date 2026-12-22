import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';

import { forkPointForItem } from './forkPoint.ts';
import { emptySessionTranscript, reduceSessionUpdate } from './sessionUpdateReducer.ts';

const chunk = (messageId: string, text: string) =>
  ({ content: { text, type: 'text' }, messageId, sessionUpdate: 'agent_message_chunk' }) as const;

// sha256("same")
const SAME = 'sha256:0967115f2813a3541eaef77de9d9d5773f1c0c04314b0bbfe4ff3b3b1c55b5d5';

describe('forkPointForItem', () => {
  it.effect('ranks identical messages and fingerprints a single-id item', () =>
    Effect.gen(function* () {
      let t = emptySessionTranscript();
      t = reduceSessionUpdate(t, chunk('a', 'same'));
      t = reduceSessionUpdate(t, {
        content: { text: 'u', type: 'text' },
        messageId: 'u1',
        sessionUpdate: 'user_message_chunk',
      });
      t = reduceSessionUpdate(t, chunk('b', 'same'));
      const point = yield* Effect.promise(() => forkPointForItem(t, 'b'));
      assert.strictEqual(point?.messageId, 'b');
      assert.strictEqual(point?.messageOccurrence, 2);
      assert.strictEqual(point?.messageFingerprint, SAME);
      const first = yield* Effect.promise(() => forkPointForItem(t, 'a'));
      assert.strictEqual(first?.messageOccurrence, 1);
    }),
  );

  it.effect('sends only the id for a merged item', () =>
    Effect.gen(function* () {
      let t = emptySessionTranscript();
      t = reduceSessionUpdate(t, chunk('m1', 'x'));
      t = reduceSessionUpdate(t, chunk('m2', 'y'));
      assert.deepStrictEqual(yield* Effect.promise(() => forkPointForItem(t, 'm1')), { messageId: 'm2' });
      assert.isUndefined(yield* Effect.promise(() => forkPointForItem(t, 'missing')));
    }),
  );
});
