import { useLayoutEffect } from 'react';
import type { FC } from 'react';

import { SHADCN_CSS_VARIABLES } from './shadcnCssVariables.ts';
import type { ThemeColors } from './themes.ts';

/**
 * Publishes the effective semantic colors as shadcn CSS variables and toggles `.dark` for both hosts.
 */
export const ShadcnThemeBridge: FC<{ readonly colors: ThemeColors }> = ({ colors }) => {
  useLayoutEffect(() => {
    const root = document.documentElement;
    for (const [key, variable] of Object.entries(SHADCN_CSS_VARIABLES)) {
      root.style.setProperty(variable, colors.shadcn[key as keyof typeof colors.shadcn]);
    }
    root.classList.toggle('dark', colors.mode === 'dark');
    root.style.backgroundColor = colors.bgDefault;
    return () => {
      for (const variable of Object.values(SHADCN_CSS_VARIABLES)) root.style.removeProperty(variable);
      root.classList.remove('dark');
      root.style.removeProperty('background-color');
    };
  }, [colors]);
  return null;
};
