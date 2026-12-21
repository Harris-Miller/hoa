import { assert, describe, it } from '@effect/vitest';

import { fontOf, selectEffectiveTheme } from './effectiveTheme.ts';
import { DEFAULT_DARK_COLORS, DEFAULT_THEME_FONT } from './themes.ts';

const hostTheme = { colors: DEFAULT_DARK_COLORS, font: DEFAULT_THEME_FONT };

describe('selectEffectiveTheme', () => {
  it('uses the preset on desktop even when matching is on', () => {
    const effective = selectEffectiveTheme({ hostTheme: undefined, matchVscodeTheme: true, themeId: 'mocha' });

    assert.deepStrictEqual(effective, { _tag: 'Preset', hosted: false, id: 'mocha' });
  });

  it('uses the Host theme in VS Code with matching on', () => {
    const effective = selectEffectiveTheme({ hostTheme, matchVscodeTheme: true, themeId: 'mocha' });

    assert.strictEqual(effective._tag, 'Host');
    if (effective._tag === 'Host') {
      assert.strictEqual(effective.theme, hostTheme);
    }
  });

  it('uses the preset in VS Code with matching off', () => {
    const effective = selectEffectiveTheme({ hostTheme, matchVscodeTheme: false, themeId: 'latte' });

    assert.deepStrictEqual(effective, { _tag: 'Preset', hosted: true, id: 'latte' });
  });
});

describe('fontOf chat sizes', () => {
  it('keeps the desktop scale: 14px, 16px on narrow panes', () => {
    const font = fontOf(selectEffectiveTheme({ hostTheme: undefined, matchVscodeTheme: true, themeId: 'mocha' }));

    assert.strictEqual(font.chatSizePx, 14);
    assert.strictEqual(font.chatNarrowSizePx, 16);
  });

  it('uses the desktop default chat size at every width in VS Code with matching off', () => {
    const font = fontOf(selectEffectiveTheme({ hostTheme, matchVscodeTheme: false, themeId: 'mocha' }));

    assert.strictEqual(font.chatSizePx, 14);
    assert.strictEqual(font.chatNarrowSizePx, 14);
  });

  it('uses the Host font with matching on', () => {
    const font = {
      ...DEFAULT_THEME_FONT,
      family: 'Host Sans',
      sizePx: 13,
      chatSizePx: 13,
      chatNarrowSizePx: 13,
      monoFamily: 'Fira Code',
    };
    const effective = selectEffectiveTheme({
      hostTheme: { colors: DEFAULT_DARK_COLORS, font },
      matchVscodeTheme: true,
      themeId: 'mocha',
    });

    assert.strictEqual(fontOf(effective), font);
  });
});
