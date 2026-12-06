import { assert, describe, it } from '@effect/vitest';

import type { UnifiedHistoryEntry } from './acpSessionBootstrap.ts';
import { handoffChainOf, handoffLineageOf } from './handoffLineage.ts';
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
const ids = (links: readonly { readonly sessionId: string }[]) => links.map(link => link.sessionId);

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

describe('handoffChainOf', () => {
  const a = row('a', { handoffTo: [ref('b')] });
  const b = row('b', { handoffFrom: ref('a'), handoffTo: [ref('c0'), ref('c')] });
  const c = row('c', { handoffFrom: ref('b') });

  it('lists ancestors, itself and the most-recent-target descendants, counting fan-out', () => {
    const chain = handoffChainOf([a, b, c], b);
    assert.deepStrictEqual(ids(chain.links), ['a', 'b', 'c']);
    assert.deepStrictEqual(
      chain.links.map(link => link.current),
      [false, true, false],
    );
    assert.strictEqual(chain.more, 1);
    assert.deepStrictEqual(ids(handoffChainOf([a, b, c], a).links), ['a', 'b', 'c']);
  });

  it('ends at an unavailable source or target', () => {
    const noSource = handoffChainOf([b], b);
    assert.deepStrictEqual(ids(noSource.links), ['a', 'b', 'c']);
    assert.isUndefined(noSource.links[0].entry);
    assert.isUndefined(noSource.links[2].entry);
  });

  it('is a single link without lineage', () => {
    assert.strictEqual(handoffChainOf([row('x')], row('x')).links.length, 1);
  });

  it('does not loop on a cycle', () => {
    const x = row('x', { handoffFrom: ref('y'), handoffTo: [ref('y')] });
    const y = row('y', { handoffFrom: ref('x'), handoffTo: [ref('x')] });
    assert.deepStrictEqual(ids(handoffChainOf([x, y], x).links), ['y', 'x']);
  });
});
