import { assert, describe, it } from '@effect/vitest';

import type { UnifiedHistoryEntry } from './acpSessionBootstrap.ts';
import { handoffChainOf, handoffLineageOf, handoffRowsOf, nestHandoffTargets } from './handoffLineage.ts';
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

describe('nestHandoffTargets', () => {
  it('places targets under their source, one level deeper, in the source creation order', () => {
    const a = row('a', { handoffTo: [ref('c', 'fresh_start'), ref('b')] });
    const b = row('b', { handoffFrom: ref('a') });
    const c = row('c', { handoffFrom: ref('a', 'fresh_start') });
    const d = row('d');
    const rows = nestHandoffTargets([b, d, a, c], [b, d, a, c]);
    assert.deepStrictEqual(
      rows.map(r => [r.entry.sessionId, r.depth]),
      [
        ['d', 0],
        ['a', 0],
        ['c', 1],
        ['b', 1],
      ],
    );
    assert.strictEqual(rows[2].caption, 'Fresh start');
  });

  it('keeps a target with a missing source at the root, captioned', () => {
    const b = row('b', { handoffFrom: ref('gone') });
    const rows = nestHandoffTargets([b], [b]);
    assert.deepStrictEqual(
      rows.map(r => r.depth),
      [0],
    );
    assert.strictEqual(rows[0].caption, 'Continued from an unavailable session');
  });

  it('keeps a target whose source exists outside this list at the root, uncaptioned', () => {
    const a = row('a', { handoffTo: [ref('b')] });
    const b = row('b', { handoffFrom: ref('a') });
    const rows = nestHandoffTargets([b], [a, b]);
    assert.deepStrictEqual(
      rows.map(r => r.depth),
      [0],
    );
    assert.isUndefined(rows[0].caption);
  });

  it('nests grandchildren and survives a cycle', () => {
    const a = row('a', { handoffTo: [ref('b')] });
    const b = row('b', { handoffFrom: ref('a'), handoffTo: [ref('c')] });
    const c = row('c', { handoffFrom: ref('b') });
    assert.deepStrictEqual(
      nestHandoffTargets([c, b, a], [c, b, a]).map(r => r.depth),
      [0, 1, 2],
    );
    const x = row('x', { handoffFrom: ref('y') });
    const y = row('y', { handoffFrom: ref('x') });
    assert.deepStrictEqual(ids(nestHandoffTargets([x, y], [x, y]).map(r => r.entry)), ['x', 'y']);
  });
});

describe('handoffRowsOf', () => {
  const a = row('a', { handoffTo: [ref('b', 'second_opinion')] });
  const b = row('b', { handoffFrom: ref('a', 'second_opinion') });
  it('nests when on, keeping a source in another list available', () => {
    const rows = handoffRowsOf([b, a], [a, b], true);
    assert.deepStrictEqual(
      rows.map(r => [r.entry.sessionId, r.depth]),
      [
        ['a', 0],
        ['b', 1],
      ],
    );
    const alone = handoffRowsOf([b], [a, b], true);
    assert.deepStrictEqual([alone[0].depth, alone[0].caption], [0, undefined]);
    assert.strictEqual(handoffRowsOf([b], [b], true)[0].caption, 'Continued from an unavailable session');
  });
  it('is flat when off', () => {
    const rows = handoffRowsOf([b, a], [a, b], false);
    assert.deepStrictEqual(
      rows.map(r => [r.entry.sessionId, r.depth, r.caption]),
      [
        ['b', 0, undefined],
        ['a', 0, undefined],
      ],
    );
  });
});
