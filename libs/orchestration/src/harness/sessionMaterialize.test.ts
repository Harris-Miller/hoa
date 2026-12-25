import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';

import { initialSessionSnapshot } from './acpSessionBootstrap.ts';
import { buildActivatedSession, historyEntryFromNew } from './sessionMaterialize.ts';

const cwd = resolve('proj');

describe('buildActivatedSession cwd continuity', () => {
  it('preserves existing snapshot cwd through activation merge', () => {
    const existing = {
      cwd,
      sessionId: 's1',
      status: 'activating' as const,
      transcript: initialSessionSnapshot('s1').transcript,
    };
    const next = buildActivatedSession('s1', [], existing);
    assert.strictEqual(next.cwd, cwd);
    assert.strictEqual(next.status, 'active');
  });

  it('create-shaped stamp via existing cwd keeps cwd after later merge', () => {
    const created = buildActivatedSession('s1', [], { cwd });
    assert.strictEqual(created.cwd, cwd);
    const remapped = buildActivatedSession('s1', [], created);
    assert.strictEqual(remapped.cwd, cwd);
  });
});

describe('historyEntryFromNew', () => {
  it('builds history entry from session/new result', () => {
    const entry = historyEntryFromNew({ sessionId: 's1' }, cwd, '2026-01-01T00:00:00.000Z');
    assert.strictEqual(entry?.sessionId, 's1');
    assert.strictEqual(entry?.cwd, cwd);
  });
});
