import { FONT_FAMILY_UI } from './tokens.ts';

export * from './paletteColors.ts';

/** UI font a Host theme sets; presets use `DEFAULT_THEME_FONT`. */
export type ThemeFont = {
  readonly family: string;
  readonly sizePx: number;
  /** Transcript prose size from 48rem and in print. */
  readonly chatSizePx: number;
  /** Transcript prose size on panes narrower than 48rem. */
  readonly chatNarrowSizePx: number;
  /** Composer input size from 48rem. */
  readonly composerSizePx: number;
  /** Composer input size on panes narrower than 48rem. */
  readonly composerNarrowSizePx: number;
  /** Monospace stack for code, paths and ids (`font-mono`). */
  readonly monoFamily: string;
};

/** Tailwind's default `font-mono` stack, kept so desktop and preset code text are unchanged. */
export const FONT_FAMILY_MONO_DEFAULT =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

export const DEFAULT_THEME_FONT: ThemeFont = {
  family: FONT_FAMILY_UI,
  sizePx: 16,
  chatSizePx: 14,
  chatNarrowSizePx: 16,
  composerSizePx: 12,
  composerNarrowSizePx: 14,
  monoFamily: FONT_FAMILY_MONO_DEFAULT,
};

/** Preset font inside a Host (VS Code) with matching off: the desktop default chat size, but never the narrow-pane bump. */
export const HOSTED_PRESET_THEME_FONT: ThemeFont = {
  ...DEFAULT_THEME_FONT,
  chatNarrowSizePx: DEFAULT_THEME_FONT.chatSizePx,
};
