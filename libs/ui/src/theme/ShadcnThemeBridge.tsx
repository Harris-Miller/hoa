import { useTheme } from '@mui/material/styles';
import { useLayoutEffect } from 'react';
import type { FC } from 'react';

/**
 * Minimal #651 compatibility bridge (the full semantic bridge is #652): publishes the active MUI palette as the
 * shadcn CSS variables on <html> and toggles `.dark`, so shadcn controls honor the active theme in both hosts.
 */
export const ShadcnThemeBridge: FC = () => {
  const { palette } = useTheme();
  useLayoutEffect(() => {
    const root = document.documentElement;
    const vars: Record<string, string> = {
      '--background': palette.background.default,
      '--foreground': palette.text.primary,
      '--card': palette.background.paper,
      '--card-foreground': palette.text.primary,
      '--popover': palette.background.paper,
      '--popover-foreground': palette.text.primary,
      '--primary': palette.primary.main,
      '--primary-foreground': palette.primary.contrastText,
      '--secondary': palette.secondary.main,
      '--secondary-foreground': palette.secondary.contrastText,
      '--muted': palette.action.hover,
      '--muted-foreground': palette.text.secondary,
      '--accent': palette.action.hover,
      '--accent-foreground': palette.text.primary,
      '--destructive': palette.error.main,
      '--border': palette.divider,
      '--input': palette.divider,
      '--ring': palette.primary.main,
    };
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
    root.classList.toggle('dark', palette.mode === 'dark');
    return () => {
      for (const name of Object.keys(vars)) root.style.removeProperty(name);
      root.classList.remove('dark');
    };
  }, [palette]);
  return null;
};
