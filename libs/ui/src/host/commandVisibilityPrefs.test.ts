import { assert, describe, it } from 'vitest';

import {
  EMPTY_COMMAND_VISIBILITY_PREFS as EMPTY,
  isCommandHidden,
  overrideCount,
  resetAll,
  resetProvider,
  setAllHidden,
  setOverride,
  visibleRows,
} from './commandVisibilityPrefs.ts';

describe('isCommandHidden', () => {
  it('follows All, with $ stripped', () => {
    const prefs = setAllHidden(EMPTY, ['$caveman'], true);
    assert.isTrue(isCommandHidden(prefs, 'codex-acp', '$caveman'));
    assert.isTrue(isCommandHidden(prefs, 'claude-agent-acp', 'caveman'));
    assert.isFalse(isCommandHidden(prefs, 'codex-acp', 'other'));
  });

  it('override beats All and survives All changes', () => {
    const hiddenAll = setAllHidden(EMPTY, ['x'], true);
    const shown = setOverride(hiddenAll, 'codex-acp', 'x', 'show');
    assert.isFalse(isCommandHidden(shown, 'codex-acp', 'x'));
    assert.isTrue(isCommandHidden(shown, 'claude-agent-acp', 'x'));
    const pinned = setOverride(EMPTY, 'codex-acp', 'y', 'hide');
    assert.isTrue(isCommandHidden(setAllHidden(pinned, ['y'], false), 'codex-acp', 'y'));
  });
});

describe('setOverride and resets', () => {
  it('inherit deletes and empties vanish', () => {
    const set = setOverride(EMPTY, 'codex-acp', 'x', 'hide');
    assert.strictEqual(overrideCount(set, 'codex-acp'), 1);
    assert.deepStrictEqual(setOverride(set, 'codex-acp', 'x', 'inherit'), EMPTY);
  });

  it('resetAll keeps overrides; resetProvider keeps others', () => {
    let prefs = setAllHidden(EMPTY, ['a'], true);
    prefs = setOverride(prefs, 'codex-acp', 'b', 'show');
    prefs = setOverride(prefs, 'claude-agent-acp', 'c', 'hide');
    assert.deepStrictEqual(resetAll(prefs).hidden, []);
    assert.strictEqual(overrideCount(resetAll(prefs), 'codex-acp'), 1);
    const cleared = resetProvider(prefs, 'codex-acp');
    assert.strictEqual(overrideCount(cleared, 'codex-acp'), 0);
    assert.strictEqual(overrideCount(cleared, 'claude-agent-acp'), 1);
    assert.deepStrictEqual(cleared.hidden, ['a']);
  });
});

describe('visibleRows', () => {
  const catalogs = {
    'claude-agent-acp': [{ isSkill: true, name: 'caveman' }],
    'codex-acp': [
      { isSkill: true, name: '$caveman' },
      { isSkill: false, name: 'status' },
    ],
    'cursor-acp': [{ isSkill: false, name: 'inactive' }],
  };
  const active = ['codex-acp', 'claude-agent-acp'] as const;

  it('All view: union of active catalogs plus All-hidden unloaded keys', () => {
    const rows = visibleRows(setAllHidden(EMPTY, ['ghost'], true), 'all', catalogs, active);
    assert.deepStrictEqual(rows.map(row => row.key).sort(), ['caveman', 'ghost', 'status']);
    assert.deepStrictEqual(rows.find(row => row.key === 'caveman')?.loadedIn, ['codex-acp', 'claude-agent-acp']);
    assert.deepStrictEqual(rows.find(row => row.key === 'ghost')?.loadedIn, []);
  });

  it('Provider view: its catalog plus pinned keys, nothing else', () => {
    const prefs = setOverride(setAllHidden(EMPTY, ['ghost'], true), 'claude-agent-acp', 'pinned', 'show');
    const rows = visibleRows(prefs, 'claude-agent-acp', catalogs, active);
    assert.deepStrictEqual(rows.map(row => row.key).sort(), ['caveman', 'pinned']);
  });
});
