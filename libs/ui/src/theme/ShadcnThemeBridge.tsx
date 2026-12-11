import { alpha } from '@mui/material/styles';
import { useLayoutEffect } from 'react';
import type { FC } from 'react';

import type { ThemeColors } from './themes.ts';

/**
 * Publishes the effective semantic colors as shadcn CSS variables and toggles `.dark` for both hosts.
 */
export const ShadcnThemeBridge: FC<{ readonly colors: ThemeColors }> = ({ colors }) => {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const vars: Record<string, string> = {
      '--background': colors.bgDefault,
      '--foreground': colors.textPrimary,
      '--card': colors.bgPaper,
      '--card-foreground': colors.textPrimary,
      '--popover': colors.bgPaper,
      '--popover-foreground': colors.textPrimary,
      '--primary': colors.primaryMain,
      '--primary-foreground': colors.onAccent,
      '--secondary': colors.secondaryMain,
      '--secondary-foreground': colors.onAccent,
      '--muted': alpha(colors.textPrimary, 0.05),
      '--muted-foreground': colors.textSecondary,
      '--accent': alpha(colors.textPrimary, 0.05),
      '--accent-foreground': colors.textPrimary,
      '--destructive': colors.errorMain,
      '--border': colors.divider,
      '--input': colors.divider,
      '--ring': colors.primaryMain,
    };
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
    root.classList.toggle('dark', colors.mode === 'dark');
    return () => {
      for (const name of Object.keys(vars)) root.style.removeProperty(name);
      root.classList.remove('dark');
    };
  }, [colors]);
  return null;
};
