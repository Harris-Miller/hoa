import { assert, describe, it } from '@effect/vitest';

import type { UnifiedHistoryEntry } from './acpSessionBootstrap.ts';
import { handoffLineageOf, handoffMarkerId } from './handoffLineage.ts';
import type { HandoffRef } from './historyEntry.ts';

const row = (
  sessionId: string,
  extra: Pick<UnifiedHistoryEntry, 'handoffFrom' | 'handoffTo'> = {},
): UnifiedHistoryEntry => ({ cwd: '/p', launchTarget: 'codex-acp', sessionId, ...extra });
const ref = (sessionId: string, mode: HandoffRef['mode'] = 'continue'): HandoffRef => ({
  launchTarget: 'codex-acp',
  mode,
  sessionId,
});

describe('handoffLineageOf', () => {
  it('resolves both sides and marks a missing counterpart unavailable', () => {
    const a = row('a', { handoffTo: [ref('b'), ref('gone')] });
    const b = row('b', { handoffFrom: ref('a') });
    const lineage = handoffLineageOf([a, b], a);
    assert.isUndefined(lineage.from);
    assert.strictEqual(lineage.to[0].entry, b);
    assert.isUndefined(lineage.to[1].entry);
    assert.strictEqual(handoffLineageOf([a, b], b).from?.entry, a);
  });
});

describe('handoffMarkerId', () => {
  it('is the id the transcript marker of that tool call gets', () => {
    assert.strictEqual(handoffMarkerId('call-1'), 'handoff:call-1');
  });
});
