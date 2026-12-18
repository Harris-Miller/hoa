import { StyledEngineProvider, ThemeProvider } from '@mui/material/styles';
import type { Theme } from '@mui/material/styles';
import type { FC, ReactNode } from 'react';

import { Toaster } from '#ui/sonner';

import type { ThemeColors } from './paletteColors.ts';
import { ShadcnThemeBridge } from './ShadcnThemeBridge.tsx';

/** Pure theme wiring shared by `AppThemeProvider` and Storybook: no host atoms. */
export const ThemeShell: FC<{
  readonly colors: ThemeColors;
  readonly theme: Theme;
  readonly children: ReactNode;
}> = ({ colors, theme, children }) => (
  // `enableCssLayer` puts MUI/Emotion styles in the `mui` cascade layer so Tailwind utilities (layer order in
  // styles/globals.css) can override them; see ADR 0020.
  <StyledEngineProvider enableCssLayer>
    <ThemeProvider noSsr theme={theme}>
      <ShadcnThemeBridge colors={colors} />
      {/* The one toast host, mounted above the children so toasts raised during startup show. */}
      <Toaster position="top-center" theme={colors.mode} />
      {children}
    </ThemeProvider>
  </StyledEngineProvider>
);
