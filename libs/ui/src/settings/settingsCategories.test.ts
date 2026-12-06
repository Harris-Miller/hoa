import { assert, describe, it } from '@effect/vitest';

import {
  filterSettingsCategories,
  isSettingsCategoryId,
  SETTINGS_CATEGORIES,
  settingsCategoryLabel,
} from './settingsCategories.ts';

describe('SETTINGS_CATEGORIES', () => {
  it('includes available categories', () => {
    assert.deepStrictEqual(
      SETTINGS_CATEGORIES.map(entry => entry.id),
      ['general', 'appearance', 'providers', 'handoffs', 'workstreams', 'about'],
    );
  });

  it('isSettingsCategoryId accepts known ids only', () => {
    assert.isTrue(isSettingsCategoryId('general'));
    assert.isFalse(isSettingsCategoryId('nope'));
  });

  it('settingsCategoryLabel resolves labels', () => {
    assert.strictEqual(settingsCategoryLabel('providers'), 'Providers');
  });

  it('filterSettingsCategories matches labels case-insensitively', () => {
    assert.deepStrictEqual(
      filterSettingsCategories('  Prov ').map(entry => entry.id),
      ['providers'],
    );
    assert.strictEqual(filterSettingsCategories('').length, SETTINGS_CATEGORIES.length);
  });
});
