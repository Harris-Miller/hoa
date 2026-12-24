import { assert, describe, it } from '@effect/vitest';
import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { HandoffRef } from '@lib/orchestration/harness/historyEntry';

import {
  handoffChainOf,
  handoffLineageOf,
  handoffMarkerId,
  handoffRowsOf,
  markerTargetsOf,
  nestHandoffTargets,
} from './handoffLineage.ts';

const row = (
  sessionId: string,
  extra: Pick<UnifiedHistoryEntry, 'handoffFrom' | 'handoffTo'> = {},
): UnifiedHistoryEntry => ({ cwd: '/p', launchTarget: 'codex-acp', sessionId, ...extra });
const ref = (sessionId: string, toolCallId?: string): HandoffRef => ({
  launchTarget: 'codex-acp',
  mode: 'continue',
  sessionId,
  ...(toolCallId === undefined ? {} : { toolCallId }),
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

const shape = (chain: ReturnType<typeof handoffChainOf>) =>
  chain.map(group => group.map(n => `${n.sessionId}${n.current ? '*' : ''}${n.entry === undefined ? '?' : ''}`));

describe('handoffChainOf', () => {
  const s = row('s', { handoffTo: [ref('t1', 'c1'), ref('t2', 'c2'), ref('gone')] });
  const t1 = row('t1', { handoffFrom: ref('s'), handoffTo: [ref('u')] });
  const t2 = row('t2', { handoffFrom: ref('s') });
  const u = row('u', { handoffFrom: ref('t1') });
  const all = [s, t1, t2, u];

  it('a source shows itself then every target, an unavailable one marked', () => {
    assert.deepStrictEqual(shape(handoffChainOf(all, s)), [['s*'], ['t1', 't2', 'gone?']]);
  });

  it('a target shows its source and every sibling, itself highlighted, then its own targets', () => {
    assert.deepStrictEqual(shape(handoffChainOf(all, t2)), [['s'], ['t1', 't2*', 'gone?']]);
    assert.deepStrictEqual(shape(handoffChainOf(all, t1)), [['s'], ['t1*', 't2', 'gone?'], ['u']]);
    assert.deepStrictEqual(shape(handoffChainOf(all, u)), [['s'], ['t1', 't2', 'gone?'], ['u*']]);
  });

  it('a deleted source degrades to an unavailable chip with only the current as sibling', () => {
    assert.deepStrictEqual(shape(handoffChainOf([t2], t2)), [['s?'], ['t2*']]);
  });

  it('a deleted source still shows its surviving sibling targets, derived from their handoffFrom', () => {
    assert.deepStrictEqual(shape(handoffChainOf([t1, t2], t2)), [['s?'], ['t1', 't2*']]);
  });

  it('expands siblings at every ancestor level, an unavailable one muted', () => {
    const v = row('v', { handoffFrom: ref('u') });
    const u2 = row('u', { handoffFrom: ref('t1'), handoffTo: [ref('v'), ref('vgone')] });
    const t1b = row('t1', { handoffFrom: ref('s'), handoffTo: [ref('u'), ref('ugone')] });
    assert.deepStrictEqual(shape(handoffChainOf([s, t1b, t2, u2, v], v)), [
      ['s'],
      ['t1', 't2', 'gone?'],
      ['u', 'ugone?'],
      ['v*', 'vgone?'],
    ]);
  });

  it('has no chain without lineage, and a cycle ends the walk', () => {
    assert.deepStrictEqual(handoffChainOf([row('x')], row('x')), []);
    const a = row('a', { handoffFrom: ref('b'), handoffTo: [ref('b')] });
    const b = row('b', { handoffFrom: ref('a'), handoffTo: [ref('a')] });
    assert.deepStrictEqual(shape(handoffChainOf([a, b], a)), [['b'], ['a*']]);
  });
});

describe('markerTargetsOf', () => {
  const lineage = (to: HandoffRef[]) => handoffLineageOf([], row('s', { handoffTo: to })).to;
  it('takes every target anchored to the marker, a retry included', () => {
    const to = lineage([ref('a', 'c1'), ref('b', 'c2'), ref('r', 'c1')]);
    assert.deepStrictEqual(
      markerTargetsOf(to, 'handoff:c1', false).map(r => r.sessionId),
      ['a', 'r'],
    );
  });
  it('falls back to the latest unanchored target on the last marker only', () => {
    const to = lineage([ref('old'), ref('new')]);
    assert.deepStrictEqual(
      markerTargetsOf(to, 'handoff:c1', true).map(r => r.sessionId),
      ['new'],
    );
    assert.deepStrictEqual(markerTargetsOf(to, 'handoff:c0', false), []);
  });
  it('never gives the last marker a target anchored to another call', () => {
    const to = lineage([ref('a', 'c1')]);
    assert.deepStrictEqual(markerTargetsOf(to, 'handoff:c2', true), []);
  });
});

describe('nestHandoffTargets', () => {
  it('places targets under their source, one level deeper, in the source recorded order', () => {
    const a = row('a', { handoffTo: [ref('c'), ref('b')] });
    const b = row('b', { handoffFrom: { ...ref('a'), mode: 'second_opinion' } });
    const c = row('c', { handoffFrom: ref('a') });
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
    assert.strictEqual(rows[3].caption, 'Second opinion');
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

  it('keeps a target whose source exists outside this list (filtered or another project) at the root, uncaptioned', () => {
    const a = row('a', { handoffTo: [ref('b')] });
    const b = row('b', { handoffFrom: ref('a') });
    const rows = nestHandoffTargets([b], [a, b]);
    assert.deepStrictEqual(
      rows.map(r => r.depth),
      [0],
    );
    assert.isUndefined(rows[0].caption);
  });

  it('nests grandchildren, shows every session once, and survives a cycle', () => {
    const a = row('a', { handoffTo: [ref('b')] });
    const b = row('b', { handoffFrom: ref('a'), handoffTo: [ref('c')] });
    const c = row('c', { handoffFrom: ref('b') });
    assert.deepStrictEqual(
      nestHandoffTargets([c, b, a], [c, b, a]).map(r => r.depth),
      [0, 1, 2],
    );
    const x = row('x', { handoffFrom: ref('y') });
    const y = row('y', { handoffFrom: ref('x') });
    assert.deepStrictEqual(
      nestHandoffTargets([x, y], [x, y]).map(r => r.entry.sessionId),
      ['x', 'y'],
    );
  });

  it('keeps a middle session at the root when only its source is filtered out, with its own target nested', () => {
    const a = row('a', { handoffTo: [ref('b')] });
    const b = row('b', { handoffFrom: ref('a'), handoffTo: [ref('c')] });
    const c = row('c', { handoffFrom: ref('b') });
    const rows = nestHandoffTargets([c, b], [a, b, c]);
    assert.deepStrictEqual(
      rows.map(r => [r.entry.sessionId, r.depth]),
      [
        ['b', 0],
        ['c', 1],
      ],
    );
  });
});

describe('nestHandoffTargets with archived sources', () => {
  const archived = (id: string, extra: Pick<UnifiedHistoryEntry, 'handoffFrom' | 'handoffTo'> = {}) => ({
    ...row(id, extra),
    archived: true as const,
  });
  const depths = (rows: ReturnType<typeof nestHandoffTargets>) => rows.map(r => [r.entry.sessionId, r.depth]);

  it('promotes a child of a hidden archived parent to the source level', () => {
    const s = row('s', { handoffTo: [ref('p')] });
    const p = archived('p', { handoffFrom: ref('s'), handoffTo: [ref('c')] });
    const c = row('c', { handoffFrom: ref('p') });
    assert.deepStrictEqual(depths(nestHandoffTargets([s, c], [s, p, c])), [
      ['s', 0],
      ['c', 1],
    ]);
  });

  it('skips several archived ancestors, keeping a visible child of the promoted one nested', () => {
    const s = row('s');
    const p1 = archived('p1', { handoffFrom: ref('s') });
    const p2 = archived('p2', { handoffFrom: ref('p1') });
    const c = row('c', { handoffFrom: ref('p2') });
    const d = row('d', { handoffFrom: ref('c') });
    assert.deepStrictEqual(depths(nestHandoffTargets([d, c, s], [s, p1, p2, c, d])), [
      ['s', 0],
      ['c', 1],
      ['d', 2],
    ]);
  });

  it('leaves a child of a hidden archived root at the root, uncaptioned', () => {
    const p = archived('p');
    const c = row('c', { handoffFrom: ref('p') });
    const rows = nestHandoffTargets([c], [p, c]);
    assert.deepStrictEqual(depths(rows), [['c', 0]]);
    assert.isUndefined(rows[0].caption);
  });

  it('does not hang on an archived cycle', () => {
    const x = archived('x', { handoffFrom: ref('y') });
    const y = archived('y', { handoffFrom: ref('x') });
    const c = row('c', { handoffFrom: ref('x') });
    assert.deepStrictEqual(depths(nestHandoffTargets([c], [x, y, c])), [['c', 0]]);
  });

  it('keeps the archived parent in place while archived sessions are shown', () => {
    const s = row('s');
    const p = archived('p', { handoffFrom: ref('s') });
    const c = row('c', { handoffFrom: ref('p') });
    assert.deepStrictEqual(depths(nestHandoffTargets([s, p, c], [s, p, c])), [
      ['s', 0],
      ['p', 1],
      ['c', 2],
    ]);
  });
});

describe('handoffRowsOf', () => {
  const a = row('a', { handoffTo: [ref('b')] });
  const b = row('b', { handoffFrom: ref('a') });
  it('nests when on', () => {
    assert.deepStrictEqual(
      handoffRowsOf([b, a], [a, b], true).map(r => [r.entry.sessionId, r.depth]),
      [
        ['a', 0],
        ['b', 1],
      ],
    );
  });
  it('is flat, in list order and uncaptioned, when off', () => {
    assert.deepStrictEqual(
      handoffRowsOf([b, a], [a, b], false).map(r => [r.entry.sessionId, r.depth, r.caption]),
      [
        ['b', 0, undefined],
        ['a', 0, undefined],
      ],
    );
  });
});
