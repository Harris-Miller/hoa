import { assert, describe, it } from '@effect/vitest';

import { longStream } from './longStream.ts';
import { loadScenario } from './registry.ts';

describe('long-stream', () => {
  it('defaults to 2000 chunks of 40 chars', () => {
    const scenario = loadScenario('long-stream', {});
    const steps = scenario.turns[0]?.steps ?? [];
    assert.strictEqual(steps.length, 2000);
    assert.ok(steps.every(step => step.kind === 'message' && step.text.length === 40));
  });

  it('honours chunks and chunkSize params and is deterministic', () => {
    const first = longStream.make({ chunkSize: '8', chunks: '3' });
    assert.deepStrictEqual(first, longStream.make({ chunkSize: '8', chunks: '3' }));
    assert.strictEqual(loadScenario('long-stream', { chunkSize: '8', chunks: '3' }).turns[0]?.steps.length, 3);
  });

  it('rejects non-positive-integer params', () => {
    assert.throws(() => longStream.make({ chunks: 'abc' }));
    assert.throws(() => longStream.make({ chunks: '0' }));
  });

  it('streams Markdown of exactly chunks x chunkSize chars when markdown=true', () => {
    const steps =
      loadScenario('long-stream', { chunks: '50', chunkSize: '40', markdown: 'true' }).turns[0]?.steps ?? [];
    const text = steps.map(step => (step.kind === 'message' ? step.text : '')).join('');
    assert.strictEqual(text.length, 2000);
    assert.include(text, '## Section 0');
    assert.include(text, '```ts');
    assert.include(text, '| key | value |');
  });

  it('prefixes history pairs and a start delay, and paces chunks with delays', () => {
    const steps =
      loadScenario('long-stream', { chunks: '2', chunkDelayMs: '5', history: '3', startDelayMs: '100' }).turns[0]
        ?.steps ?? [];
    assert.deepStrictEqual(
      steps.map(step => step.kind),
      [
        'toolCall',
        'message',
        'toolCall',
        'message',
        'toolCall',
        'message',
        'delay',
        'message',
        'delay',
        'message',
        'delay',
      ],
    );
  });
});
