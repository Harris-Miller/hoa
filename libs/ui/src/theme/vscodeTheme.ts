import { alpha, darken, lighten } from './colorMath.ts';
import { DEFAULT_DARK_COLORS, DEFAULT_LIGHT_COLORS, DEFAULT_THEME_FONT, HOSTED_PRESET_THEME_FONT } from './themes.ts';
import type { ThemeColors, ThemeFont } from './themes.ts';

/** Colors and font a Host reads from its own theme and hands to the shared UI (VS Code only today). */
export type HostTheme = {
  readonly colors: ThemeColors;
  readonly font: ThemeFont;
};

/**
 * Reads one VS Code variable by its color id (`button.background`) or its font name (`font-family`), without the
 * `--vscode-` prefix. Returns `''` when the active theme leaves it unset.
 */
export type VscodeVarReader = (name: string) => string;

/** CSS custom property VS Code writes for a color id or font name. */
export const vscodeVarName = (name: string): string => `--vscode-${name.replaceAll('.', '-')}`;

/** `data-vscode-theme-kind` values that are light; every other kind is dark. */
const isLightKind = (kind: string | undefined): boolean =>
  kind === 'vscode-light' || kind === 'vscode-high-contrast-light';

/**
 * Builds the Host theme from the active VS Code theme's variables. Each color tries a short chain of variables and
 * otherwise falls back to the preset that matches the theme kind (Default (Dark) for dark, Default (Light) for light), so no empty
 * value reaches the theme.
 */
export const themeFromVscode = (read: VscodeVarReader, kind: string | undefined): HostTheme => {
  const preset = isLightKind(kind) ? DEFAULT_LIGHT_COLORS : DEFAULT_DARK_COLORS;
  const pick = (fallback: string, ...names: readonly string[]): string => {
    for (const name of names) {
      const value = read(name).trim();
      if (value !== '') {
        return value;
      }
    }
    return fallback;
  };

  const dark = !isLightKind(kind);
  const base = preset.shadcn;
  const background = pick(base.background, 'sideBar.background', 'editor.background');
  const foreground = pick(base.foreground, 'sideBar.foreground', 'foreground');
  const primary = pick(base.primary, 'button.background', 'focusBorder');
  const secondary = pick(base.secondary, 'descriptionForeground');
  const card = pick(base.card, 'editorWidget.background', 'menu.background');
  const commandChipForeground = pick(primary, 'chat.slashCommandForeground');
  const destructive = pick(base.destructive, 'errorForeground');
  const info = pick(base.info, 'editorInfo.foreground');
  const success = pick(base.success, 'charts.green');
  const warning = pick(base.warning, 'editorWarning.foreground');
  const primaryForeground = pick(base.primaryForeground, 'button.foreground');
  const border = pick(base.border, 'widget.border', 'panel.border');
  const muted = `color-mix(in srgb, ${foreground} 5%, transparent)`;

  const sizePx = Number.parseFloat(read('font-size'));
  const validSize = Number.isFinite(sizePx) && sizePx > 0;
  // Chat prose, composer and code follow the user's editor font (`editor.fontSize` / `editor.fontFamily`); the
  // workbench size (`--vscode-font-size`) stays the base for UI chrome and is the fallback when the editor size is unset.
  const editorSizePx = Number.parseFloat(read('editor-font-size'));
  const matchedSizePx = editorSizePx > 0 ? editorSizePx : validSize ? sizePx : undefined;

  return {
    colors: {
      commandChipBackground: pick(alpha(commandChipForeground, 0.12), 'chat.slashCommandBackground'),
      commandChipForeground,
      composerBackground: pick(card, 'input.background'),
      mode: dark ? 'dark' : 'light',
      shadcn: {
        background,
        foreground,
        card,
        cardForeground: foreground,
        popover: card,
        popoverForeground: foreground,
        primary,
        primaryForeground,
        destructive,
        destructiveForeground: dark ? lighten(destructive, 0.2) : darken(destructive, 0.2),
        info,
        infoForeground: dark ? lighten(info, 0.2) : darken(info, 0.2),
        success,
        successForeground: dark ? lighten(success, 0.2) : darken(success, 0.2),
        warning,
        warningForeground: dark ? lighten(warning, 0.2) : darken(warning, 0.2),
        border,
        secondary,
        secondaryForeground: primaryForeground,
        muted,
        mutedForeground: pick(base.mutedForeground, 'descriptionForeground'),
        accent: muted,
        accentForeground: foreground,
        input: border,
        ring: primary,
      },
      userMessageBackground: pick(alpha(secondary, dark ? 0.32 : 0.18), 'chat.requestBackground'),
    },
    font: {
      family: pick(DEFAULT_THEME_FONT.family, 'font-family'),
      sizePx: validSize ? sizePx : DEFAULT_THEME_FONT.sizePx,
      chatSizePx: matchedSizePx ?? HOSTED_PRESET_THEME_FONT.chatSizePx,
      chatNarrowSizePx: matchedSizePx ?? HOSTED_PRESET_THEME_FONT.chatNarrowSizePx,
      composerSizePx: matchedSizePx ?? HOSTED_PRESET_THEME_FONT.composerSizePx,
      composerNarrowSizePx: matchedSizePx ?? HOSTED_PRESET_THEME_FONT.composerNarrowSizePx,
      monoFamily: pick(DEFAULT_THEME_FONT.monoFamily, 'editor-font-family'),
    },
  };
};
