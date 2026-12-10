import { assert, describe, it } from '@effect/vitest';

import {
  EMPTY_COMMAND_VISIBILITY_PREFS as EMPTY,
  isCommandHidden,
  overrideCount,
  resetAll,
  resetProvider,
  setAllHidden,
  setOverride,
  setProviderVisibility,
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
  const none = () => false;

  it('All view: union of active catalogs plus All-hidden unloaded keys', () => {
    const rows = visibleRows(setAllHidden(EMPTY, ['ghost'], true), 'all', catalogs, active, none);
    assert.deepStrictEqual(rows.map(row => row.name).sort(), ['caveman', 'ghost', 'status']);
    assert.deepStrictEqual(rows.find(row => row.name === 'caveman')?.loadedIn, ['codex-acp', 'claude-agent-acp']);
    assert.deepStrictEqual(rows.find(row => row.name === 'ghost')?.loadedIn, []);
  });

  it('lists a launch target once when it has both a command and a skill of the same bare name', () => {
    const both = {
      'codex-acp': [
        { isSkill: false, name: 'review' },
        { isSkill: true, name: '$review' },
      ],
    };
    const rows = visibleRows(EMPTY, 'all', both, ['codex-acp'], none);
    assert.deepStrictEqual(
      rows.map(row => row.name),
      ['review'],
    );
    assert.deepStrictEqual(rows[0]?.loadedIn, ['codex-acp']);
  });

  it('Provider view: its catalog plus pinned keys, nothing else', () => {
    const prefs = setOverride(setAllHidden(EMPTY, ['ghost'], true), 'claude-agent-acp', 'pinned', 'show');
    const rows = visibleRows(prefs, 'claude-agent-acp', catalogs, active, none);
    assert.deepStrictEqual(rows.map(row => row.name).sort(), ['caveman', 'pinned']);
  });

  it('leaves built-in hidden names out of a provider view, and out of All only when every provider hides them', () => {
    const withLogout = {
      ...catalogs,
      'claude-agent-acp': [...catalogs['claude-agent-acp'], { isSkill: false, name: 'logout' }],
      'codex-acp': [...catalogs['codex-acp'], { isSkill: false, name: 'logout' }, { isSkill: false, name: 'fast' }],
    };
    const builtIn = (target: string, name: string) =>
      (target === 'codex-acp' && name === 'logout') || (target === 'claude-agent-acp' && name === 'logout');
    const keys = (scope: Parameters<typeof visibleRows>[1]) =>
      visibleRows(EMPTY, scope, withLogout, active, builtIn)
        .map(row => row.name)
        .sort();
    assert.deepStrictEqual(keys('codex-acp'), ['caveman', 'fast', 'status']);
    assert.deepStrictEqual(keys('all'), ['caveman', 'fast', 'status']);
    const onlyCodex = (target: string, name: string) => target === 'codex-acp' && name === 'logout';
    const all = visibleRows(EMPTY, 'all', withLogout, active, onlyCodex).map(row => row.name);
    assert.include(all, 'logout');
  });
});

describe('setProviderVisibility', () => {
  it('uses Inherit where All already matches the target and an explicit override otherwise', () => {
    const base = setAllHidden(EMPTY, ['a'], true);
    const hidden = setProviderVisibility(base, 'codex-acp', ['a', 'b'], false);
    assert.deepStrictEqual(hidden.overrides, { 'codex-acp': { b: 'hide' } });
    const shown = setProviderVisibility(hidden, 'codex-acp', ['a', 'b'], true);
    assert.deepStrictEqual(shown.overrides, { 'codex-acp': { a: 'show' } });
  });

  it('drops an existing override that is now redundant', () => {
    const prefs = setOverride(EMPTY, 'codex-acp', 'a', 'hide');
    assert.deepStrictEqual(setProviderVisibility(prefs, 'codex-acp', ['a'], true).overrides, {});
  });
});
