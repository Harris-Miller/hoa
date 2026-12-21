import { FONT_FAMILY_UI } from './tokens.ts';

export * from './paletteColors.ts';

/** UI font a Host theme sets; presets use `DEFAULT_THEME_FONT`. */
export type ThemeFont = {
  readonly family: string;
  readonly sizePx: number;
  /** Host editor font size (`editor.fontSize`): sizes chat prose and the composer when matching the Host theme. */
  readonly editorSizePx?: number;
  /** Monospace stack for code, paths and ids (`font-mono`). */
  readonly monoFamily: string;
};

/** Tailwind's default `font-mono` stack, kept so desktop and preset code text are unchanged. */
export const FONT_FAMILY_MONO_DEFAULT =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

export const DEFAULT_THEME_FONT: ThemeFont = {
  family: FONT_FAMILY_UI,
  sizePx: 16,
  monoFamily: FONT_FAMILY_MONO_DEFAULT,
};
