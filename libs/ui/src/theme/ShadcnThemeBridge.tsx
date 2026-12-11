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
      '--background': colors.shadcn.background,
      '--foreground': colors.shadcn.foreground,
      '--card': colors.shadcn.card,
      '--card-foreground': colors.shadcn.cardForeground,
      '--popover': colors.shadcn.popover,
      '--popover-foreground': colors.shadcn.popoverForeground,
      '--primary': colors.shadcn.primary,
      '--primary-foreground': colors.shadcn.primaryForeground,
      '--secondary': colors.shadcn.secondary,
      '--secondary-foreground': colors.shadcn.secondaryForeground,
      '--muted': colors.shadcn.muted,
      '--muted-foreground': colors.shadcn.mutedForeground,
      '--accent': colors.shadcn.accent,
      '--accent-foreground': colors.shadcn.accentForeground,
      '--destructive': colors.shadcn.destructive,
      '--border': colors.shadcn.border,
      '--input': colors.shadcn.input,
      '--ring': colors.shadcn.ring,
    };
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
    root.classList.toggle('dark', colors.mode === 'dark');
    root.style.backgroundColor = colors.bgDefault;
    return () => {
      for (const name of Object.keys(vars)) root.style.removeProperty(name);
      root.classList.remove('dark');
      root.style.removeProperty('background-color');
    };
  }, [colors]);
  return null;
};
