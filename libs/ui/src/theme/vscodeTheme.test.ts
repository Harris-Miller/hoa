import { assert, describe, it } from '@effect/vitest';

import { DEFAULT_DARK_COLORS, DEFAULT_LIGHT_COLORS, DEFAULT_THEME_FONT, HOSTED_PRESET_THEME_FONT } from './themes.ts';
import { themeFromVscode } from './vscodeTheme.ts';

/** Fake variable reader: unset names read as `''`, exactly like a missing `--vscode-*` property. */
const readerOf =
  (vars: Readonly<Record<string, string>>) =>
  (name: string): string =>
    vars[name] ?? '';

describe('themeFromVscode', () => {
  it('maps present variables onto theme colors and font', () => {
    const { colors, font } = themeFromVscode(
      readerOf({
        'button.background': '#0e639c',
        'button.foreground': '#ffffff',
        'button.hoverBackground': '#1177bb',
        descriptionForeground: '#9d9d9d',
        'editorWidget.background': '#202020',
        errorForeground: '#f48771',
        'font-family': '"Segoe UI", sans-serif',
        'font-size': '14px',
        'scrollbarSlider.background': '#79797966',
        'sideBar.background': '#252526',
        'sideBar.foreground': '#cccccc',
        'widget.border': '#454545',
      }),
      'vscode-dark',
    );

    assert.strictEqual(colors.shadcn.background, '#252526');
    assert.strictEqual(colors.shadcn.card, '#202020');
    assert.strictEqual(colors.shadcn.border, '#454545');
    assert.strictEqual(colors.shadcn.foreground, '#cccccc');
    assert.strictEqual(colors.shadcn.mutedForeground, '#9d9d9d');
    assert.strictEqual(colors.shadcn.primary, '#0e639c');
    assert.strictEqual(colors.shadcn.primaryForeground, '#ffffff');
    assert.strictEqual(colors.shadcn.destructive, '#f48771');
    assert.strictEqual(colors.mode, 'dark');
    assert.deepStrictEqual(font, {
      family: '"Segoe UI", sans-serif',
      sizePx: 14,
      chatSizePx: 14,
      chatNarrowSizePx: 14,
      composerSizePx: 14,
      composerNarrowSizePx: 14,
      monoFamily: DEFAULT_THEME_FONT.monoFamily,
    });
  });

  it('maps the slash-command colors onto the command chip', () => {
    const { colors } = themeFromVscode(
      readerOf({ 'chat.slashCommandBackground': '#264f7855', 'chat.slashCommandForeground': '#85b6ff' }),
      'vscode-dark',
    );

    assert.strictEqual(colors.commandChipForeground, '#85b6ff');
    assert.strictEqual(colors.commandChipBackground, '#264f7855');
  });

  it('walks each variable chain in order', () => {
    const viaEditor = themeFromVscode(readerOf({ 'editor.background': '#111111' }), 'vscode-dark').colors;
    assert.strictEqual(viaEditor.shadcn.background, '#111111');

    const viaMenu = themeFromVscode(readerOf({ 'menu.background': '#222222' }), 'vscode-dark').colors;
    assert.strictEqual(viaMenu.shadcn.card, '#222222');

    const widgetWins = themeFromVscode(
      readerOf({ 'editorWidget.background': '#333333', 'menu.background': '#222222' }),
      'vscode-dark',
    ).colors;
    assert.strictEqual(widgetWins.shadcn.card, '#333333');

    const viaFocus = themeFromVscode(readerOf({ focusBorder: '#007fd4' }), 'vscode-dark').colors;
    assert.strictEqual(viaFocus.shadcn.primary, '#007fd4');
  });

  it('trims values and treats blank as missing', () => {
    const { colors } = themeFromVscode(
      readerOf({ 'editorWidget.background': '   ', 'menu.background': ' #222222 ', 'sideBar.background': ' #252526' }),
      'vscode-dark',
    );

    assert.strictEqual(colors.shadcn.background, '#252526');
    assert.strictEqual(colors.shadcn.card, '#222222');
  });

  it('falls back to Default (Dark) for dark kinds with every field set', () => {
    for (const kind of ['vscode-dark', 'vscode-high-contrast', undefined, 'something-new']) {
      const { colors, font } = themeFromVscode(readerOf({}), kind);

      assert.strictEqual(colors.mode, 'dark');
      assert.strictEqual(colors.shadcn.background, DEFAULT_DARK_COLORS.shadcn.background);
      assert.strictEqual(colors.shadcn.card, DEFAULT_DARK_COLORS.shadcn.card);
      assert.strictEqual(colors.shadcn.foreground, DEFAULT_DARK_COLORS.shadcn.foreground);
      assert.strictEqual(colors.shadcn.primary, DEFAULT_DARK_COLORS.shadcn.primary);
      assert.deepStrictEqual(font, HOSTED_PRESET_THEME_FONT);
      const { shadcn, ...otherColors } = colors;
      for (const [key, value] of Object.entries({ ...otherColors, ...shadcn })) {
        assert.isTrue(value.length > 0, `${kind}: ${key} is empty`);
      }
    }
  });

  it('falls back to Default (Light) for light kinds with every field set', () => {
    for (const kind of ['vscode-light', 'vscode-high-contrast-light']) {
      const { colors } = themeFromVscode(readerOf({}), kind);

      assert.strictEqual(colors.mode, 'light');
      assert.strictEqual(colors.shadcn.background, DEFAULT_LIGHT_COLORS.shadcn.background);
      assert.strictEqual(colors.shadcn.card, DEFAULT_LIGHT_COLORS.shadcn.card);
      assert.strictEqual(colors.shadcn.foreground, DEFAULT_LIGHT_COLORS.shadcn.foreground);
      assert.strictEqual(colors.shadcn.primary, DEFAULT_LIGHT_COLORS.shadcn.primary);
      const { shadcn, ...otherColors } = colors;
      for (const [key, value] of Object.entries({ ...otherColors, ...shadcn })) {
        assert.isTrue(value.length > 0, `${kind}: ${key} is empty`);
      }
    }
  });

  it('tints the fallback user bubble lighter for light kinds', () => {
    const vars = { descriptionForeground: '#808080' };
    const dark = themeFromVscode(readerOf(vars), 'vscode-dark').colors.userMessageBackground;
    const light = themeFromVscode(readerOf(vars), 'vscode-light').colors.userMessageBackground;

    assert.strictEqual(dark, 'rgba(128, 128, 128, 0.32)');
    assert.strictEqual(light, 'rgba(128, 128, 128, 0.18)');
  });

  it('sizes chat and composer text from the editor font size (editor.fontSize) at every width', () => {
    const { font } = themeFromVscode(readerOf({ 'font-size': '13px', 'editor-font-size': '17px' }), 'vscode-dark');
    assert.strictEqual(font.sizePx, 13);
    for (const size of [font.chatSizePx, font.chatNarrowSizePx, font.composerSizePx, font.composerNarrowSizePx]) {
      assert.strictEqual(size, 17);
    }
  });

  it('falls back to the workbench font size when the editor font size is unusable', () => {
    for (const size of ['', 'large', '0px']) {
      const { font } = themeFromVscode(readerOf({ 'font-size': '13px', 'editor-font-size': size }), 'vscode-dark');
      assert.strictEqual(font.chatSizePx, 13);
      assert.strictEqual(font.composerSizePx, 13);
    }
  });

  it('uses the editor font family (editor.fontFamily) for monospace text only', () => {
    const { font } = themeFromVscode(
      readerOf({ 'font-family': 'Segoe UI', 'editor-font-family': '"Fira Code", monospace' }),
      'vscode-dark',
    );
    assert.strictEqual(font.monoFamily, '"Fira Code", monospace');
    assert.strictEqual(font.family, 'Segoe UI');
  });

  it('ignores an unusable font size', () => {
    for (const size of ['', 'large', '0px', '-3px']) {
      const { font } = themeFromVscode(readerOf({ 'font-size': size }), 'vscode-dark');
      assert.strictEqual(font.sizePx, DEFAULT_THEME_FONT.sizePx);
      assert.strictEqual(font.chatSizePx, DEFAULT_THEME_FONT.chatSizePx);
      assert.strictEqual(font.chatNarrowSizePx, DEFAULT_THEME_FONT.chatSizePx);
      assert.strictEqual(font.composerSizePx, DEFAULT_THEME_FONT.composerSizePx);
    }
  });
});
