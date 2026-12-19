import { useLayoutEffect } from 'react';
import type { FC } from 'react';

import { HOA_CSS_VARIABLES, SHADCN_CSS_VARIABLES } from './shadcnCssVariables.ts';
import type { ThemeColors, ThemeFont } from './themes.ts';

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
    root.style.setProperty('--hoa-font-family', font.family);
    root.style.setProperty('--hoa-font-size', `${font.sizePx}px`);
    root.classList.toggle('dark', colors.mode === 'dark');
    root.style.backgroundColor = colors.bgDefault;
    return () => {
      for (const variable of [...Object.values(SHADCN_CSS_VARIABLES), ...Object.values(HOA_CSS_VARIABLES)]) {
        root.style.removeProperty(variable);
      }
      root.style.removeProperty('--hoa-font-family');
      root.style.removeProperty('--hoa-font-size');
      root.classList.remove('dark');
      root.style.removeProperty('background-color');
    };
  }, [colors, font]);
  return null;
};
