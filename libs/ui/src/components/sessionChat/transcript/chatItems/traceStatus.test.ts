import { assert, describe, it } from '@effect/vitest';

import { traceStatus } from './traceStatus.ts';

describe('traceStatus', () => {
  it('maps ACP statuses to one Trace state shared by plans and tool calls', () => {
    assert.strictEqual(traceStatus('failed'), 'error');
    assert.strictEqual(traceStatus('in_progress'), 'running');
    assert.strictEqual(traceStatus('pending'), 'pending');
    assert.isUndefined(traceStatus('completed'));
    assert.isUndefined(traceStatus('cancelled'));
    assert.isUndefined(traceStatus(undefined));
  });
});
