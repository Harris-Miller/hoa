import { useLayoutEffect } from 'react';
import type { FC } from 'react';

import type { ThemeColors } from './paletteColors.ts';
import { HOA_CSS_VARIABLES, HOA_FONT_VARIABLES, SHADCN_CSS_VARIABLES } from './shadcnCssVariables.ts';
import type { ThemeFont } from './themes.ts';

/**
 * Publishes the effective semantic colors as shadcn CSS variables and toggles `.dark` for both hosts.
 */
export const ShadcnThemeBridge: FC<{ readonly colors: ThemeColors; readonly font: ThemeFont }> = ({ colors, font }) => {
  useLayoutEffect(() => {
    const root = document.documentElement;
    for (const [key, variable] of Object.entries(SHADCN_CSS_VARIABLES)) {
      root.style.setProperty(variable, colors.shadcn[key as keyof typeof colors.shadcn]);
    }
    for (const [key, variable] of Object.entries(HOA_CSS_VARIABLES)) {
      root.style.setProperty(variable, colors[key as keyof typeof HOA_CSS_VARIABLES]);
    }
    root.style.setProperty(HOA_FONT_VARIABLES.family, font.family);
    root.style.setProperty(HOA_FONT_VARIABLES.size, `${font.sizePx}px`);
    root.style.setProperty(HOA_FONT_VARIABLES.chatSize, `${font.chatSizePx}px`);
    root.style.setProperty(HOA_FONT_VARIABLES.chatSizeNarrow, `${font.chatNarrowSizePx}px`);
    root.style.setProperty(HOA_FONT_VARIABLES.composerSize, `${font.composerSizePx}px`);
    root.style.setProperty(HOA_FONT_VARIABLES.composerSizeNarrow, `${font.composerNarrowSizePx}px`);
    root.style.setProperty(HOA_FONT_VARIABLES.mono, font.monoFamily);
    root.classList.toggle('dark', colors.mode === 'dark');
    root.style.backgroundColor = colors.shadcn.background;
    return () => {
      for (const variable of [...Object.values(SHADCN_CSS_VARIABLES), ...Object.values(HOA_CSS_VARIABLES)]) {
        root.style.removeProperty(variable);
      }
      root.style.removeProperty(HOA_FONT_VARIABLES.family);
      root.style.removeProperty(HOA_FONT_VARIABLES.size);
      root.style.removeProperty(HOA_FONT_VARIABLES.chatSize);
      root.style.removeProperty(HOA_FONT_VARIABLES.chatSizeNarrow);
      root.style.removeProperty(HOA_FONT_VARIABLES.composerSize);
      root.style.removeProperty(HOA_FONT_VARIABLES.composerSizeNarrow);
      root.style.removeProperty(HOA_FONT_VARIABLES.mono);
      root.classList.remove('dark');
      root.style.removeProperty('background-color');
    };
  }, [colors, font]);
  return null;
};
