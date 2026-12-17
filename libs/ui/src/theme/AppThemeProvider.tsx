import { useAtomValue } from '@effect/atom-react';
import { StyledEngineProvider, ThemeProvider } from '@mui/material/styles';
import type { FC, ReactNode } from 'react';

import { Toaster } from '#ui/sonner';

import { effectiveThemeAtom } from '../atoms/boundHarnessAtoms.ts';
import { colorsOf, muiThemeOf } from './effectiveTheme.ts';
import { ShadcnThemeBridge } from './ShadcnThemeBridge.tsx';

export const AppThemeProvider: FC<{ readonly children: ReactNode }> = ({ children }) => {
  const effectiveTheme = useAtomValue(effectiveThemeAtom);
  const colors = colorsOf(effectiveTheme);

  return (
    // `enableCssLayer` puts MUI/Emotion styles in the `mui` cascade layer so Tailwind utilities (layer order in
    // styles/globals.css) can override them; see ADR 0020.
    <StyledEngineProvider enableCssLayer>
      <ThemeProvider noSsr theme={muiThemeOf(effectiveTheme)}>
        <ShadcnThemeBridge colors={colors} />
        {/* The one toast host: above every gate, so toasts raised during startup show. */}
        <Toaster position="top-center" theme={colors.mode} />
        {children}
      </ThemeProvider>
    </StyledEngineProvider>
  );
};
