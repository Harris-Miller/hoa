import { assert, describe, it } from '@effect/vitest';

import type { UnifiedHistoryEntry } from './acpSessionBootstrap.ts';
import { handoffChainOf, handoffLineageOf, handoffMarkerId, markerTargetsOf } from './handoffLineage.ts';
import type { HandoffRef } from './historyEntry.ts';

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
