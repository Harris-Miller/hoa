import { DEFAULT_THEME_FONT, HOSTED_PRESET_THEME_FONT, THEME_COLORS } from './themes.ts';
import type { ThemeColors, ThemeFont, ThemeId } from './themes.ts';
import type { HostTheme } from './vscodeTheme.ts';

/** The theme the app shows: the painted palette, or the one the Host supplies. */
export type EffectiveTheme =
  | { readonly _tag: 'Host'; readonly theme: HostTheme }
  | { readonly _tag: 'Preset'; readonly hosted: boolean; readonly id: ThemeId };

/** A Host theme wins only when the Host supplies one and Match VS Code theme is on; desktop never supplies one. */
export const selectEffectiveTheme = (input: {
  readonly hostTheme: HostTheme | undefined;
  readonly matchVscodeTheme: boolean;
  readonly themeId: ThemeId;
}): EffectiveTheme =>
  input.matchVscodeTheme && input.hostTheme !== undefined
    ? { _tag: 'Host', theme: input.hostTheme }
    : { _tag: 'Preset', hosted: input.hostTheme !== undefined, id: input.themeId };

export const colorsOf = (effective: EffectiveTheme): ThemeColors =>
  effective._tag === 'Host' ? effective.theme.colors : THEME_COLORS[effective.id];

export const fontOf = (effective: EffectiveTheme): ThemeFont =>
  effective._tag === 'Host' ? effective.theme.font : effective.hosted ? HOSTED_PRESET_THEME_FONT : DEFAULT_THEME_FONT;
