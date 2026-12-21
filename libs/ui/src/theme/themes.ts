import { FONT_FAMILY_UI } from './tokens.ts';

export * from './paletteColors.ts';

/** UI font a Host theme sets; presets use `DEFAULT_THEME_FONT`. */
export type ThemeFont = {
  readonly family: string;
  readonly sizePx: number;
};

export const DEFAULT_THEME_FONT: ThemeFont = { family: FONT_FAMILY_UI, sizePx: 16 };
