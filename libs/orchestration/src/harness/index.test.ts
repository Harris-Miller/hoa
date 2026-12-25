import { assert, describe, it } from '@effect/vitest';

import { bufferTextChunk } from './harnessChunkBuffer.ts';
import * as harness from './index.ts';
import * as sessionRpc from './sessionRpc.ts';

describe('harness main entry', () => {
  it('exposes the session RPCs as a namespace and the chunk buffer', () => {
    assert.strictEqual(harness.sessionRpc.sendPrompt, sessionRpc.sendPrompt);
    assert.strictEqual(harness.bufferTextChunk, bufferTextChunk);
  });
});
