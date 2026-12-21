import { assert, describe, it } from '@effect/vitest';

import { decodeScenario } from '../scenario.ts';
import { longStream } from './longStream.ts';

describe('long-stream', () => {
  it('defaults to 2000 chunks of 40 chars', () => {
    const scenario = decodeScenario(longStream.make({}));
    const steps = scenario.turns[0]?.steps ?? [];
    assert.strictEqual(steps.length, 2000);
    assert.ok(steps.every(step => step.kind === 'message' && step.text.length === 40));
  });

  it('honours chunks and chunkSize params and is deterministic', () => {
    const first = longStream.make({ chunkSize: '8', chunks: '3' });
    assert.deepStrictEqual(first, longStream.make({ chunkSize: '8', chunks: '3' }));
    assert.strictEqual(decodeScenario(first).turns[0]?.steps.length, 3);
  });

  it('rejects non-positive-integer params', () => {
    assert.throws(() => longStream.make({ chunks: 'abc' }));
    assert.throws(() => longStream.make({ chunks: '0' }));
  });
});
