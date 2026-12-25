import { assert, describe, it } from '@effect/vitest';
import type { FeedChunkFrame } from '@lib/orchestration/protocol';

import { DEFAULT_FEED_LIMITS, makeFeedSender } from './feedSender.ts';

describe('feed backlog', () => {
  it('counts a partially sent change and replaces it with a fresh snapshot', () => {
    const frames: FeedChunkFrame[] = [];
    const sender = makeFeedSender(
      { ...DEFAULT_FEED_LIMITS, backlogBytes: 700, chunkChars: 100, inFlightBytes: 300 },
      frame => frames.push(frame),
    );
    let revision = 1;
    let state = { text: '' };
    sender.subscribe({ kind: 'summary' }, () => ({ revision, state }));
    sender.ack(frames[0].seq);

    state = { text: 'a'.repeat(500) };
    revision = 2;
    sender.changes('summary', revision, { ops: [{ op: 'set', path: ['text'], value: state.text }] });
    const started = frames.slice(1);
    assert.isNotEmpty(started);
    assert.isBelow(started.length, started[0].count);

    state = { text: 'b'.repeat(500) };
    revision = 3;
    sender.changes('summary', revision, { ops: [{ op: 'set', path: ['text'], value: state.text }] });
    const restartIndex = frames.length;
    for (let index = 1; index < frames.length; index += 1) sender.ack(frames[index].seq);

    const restarted = frames.slice(restartIndex);
    assert.isNotEmpty(restarted);
    assert.isTrue(restarted.every(frame => frame.payload === 'snapshot' && frame.revision === 3));
    assert.strictEqual(restarted.map(frame => frame.data).join(''), JSON.stringify({ state }));
  });
});
