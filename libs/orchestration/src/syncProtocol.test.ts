import { assert, describe, it } from '@effect/vitest';
import { Schema } from 'effect';

import { applyFeedOps, diffFeed, FeedRef, makeFeedAssembler } from './syncProtocol.ts';
import type { FeedChunkFrame } from './syncProtocol.ts';

describe('feed diffs', () => {
  it('sends streamed text as an append, and reproduces the next state', () => {
    const before = { draft: null, items: [{ text: 'Hel' }], queued: 'x', tags: ['a', 'b'] };
    const after = { draft: { text: '' }, items: [{ text: 'Hello' }, { text: 'two' }], tags: ['a'] };
    const ops = diffFeed(before, after);
    assert.deepInclude(ops, { op: 'append', path: ['items', 0, 'text'], value: 'lo' });
    assert.deepStrictEqual(applyFeedOps(before, ops), after);
  });
});

describe('feed refs', () => {
  it('admit only known launch targets and bounded Session ids', () => {
    const valid = Schema.is(FeedRef);
    const ref = (launchTarget: string, sessionId: string) => ({ kind: 'session', launchTarget, sessionId });
    assert.isTrue(valid(ref('mock-acp', 's1')));
    assert.isFalse(valid(ref('other', 's1')));
    assert.isFalse(valid(ref('mock-acp', '')));
    assert.isFalse(valid(ref('mock-acp', 'x'.repeat(2000))));
  });
});

describe('feed assembler', () => {
  const feed = { kind: 'session', launchTarget: 'mock-acp', sessionId: 's1' } as const;
  const state = { draft: null, session: null, subagents: {}, unnamed: 'kept' };
  const chunk = (fields: Partial<FeedChunkFrame>): FeedChunkFrame => ({
    count: 1,
    data: JSON.stringify({ state }),
    feed,
    index: 0,
    payload: 'snapshot',
    revision: 1,
    seq: 1,
    type: 'feedChunk',
    ...fields,
  });
  const changes = (revision: number) => chunk({ data: '{"ops":[]}', payload: 'changes', revision });

  it('reports a missing revision or chunk instead of applying around it', () => {
    const assembler = makeFeedAssembler();
    assert.strictEqual(assembler.accept(chunk({}))._tag, 'Applied');
    assert.strictEqual(assembler.accept(changes(2))._tag, 'Applied');
    assert.strictEqual(assembler.accept(changes(4))._tag, 'Gap');
    assert.strictEqual(assembler.accept(chunk({ count: 3, index: 1 }))._tag, 'Gap');
  });

  it('reports an unreadable or wrongly shaped payload as a gap and keeps the last good revision', () => {
    const assembler = makeFeedAssembler();
    const first = assembler.accept(chunk({}));
    // Fields the guard does not name survive it.
    assert.deepStrictEqual(first, { _tag: 'Applied', revision: 1, state } as never);
    const bad = (data: string, payload: FeedChunkFrame['payload'] = 'changes') =>
      assembler.accept(chunk({ data, payload, revision: 2 }))._tag;
    assert.strictEqual(bad('not json'), 'Gap');
    assert.strictEqual(bad('{"ops":[{"op":"set","path":["session"],"value":{"status":"active"}}]}'), 'Gap');
    assert.strictEqual(bad('{"state":{"draft":null}}', 'snapshot'), 'Gap');
    assert.strictEqual(assembler.accept(changes(2))._tag, 'Applied');
  });
  it('rejects malformed queued drafts before projecting the revision', () => {
    const assembler = makeFeedAssembler();
    const draft = { attachments: [], text: 'draft', version: 4 };
    const update = (queued: unknown) =>
      chunk({ data: JSON.stringify({ state: { ...state, draft: { ...draft, queued } } }) });
    assert.strictEqual(assembler.accept(update({}))._tag, 'Gap');
    assert.strictEqual(
      assembler.accept(
        update({ ...draft, attachments: [{ id: 'picture', mimeType: 'image/png', name: 'picture', uri: {} }] }),
      )._tag,
      'Gap',
    );
    assert.strictEqual(assembler.accept(update(draft))._tag, 'Applied');
  });
});
