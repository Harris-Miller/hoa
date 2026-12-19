import type { FC, ReactNode } from 'react';

import { Toaster } from '#ui/sonner';

import type { ThemeColors } from './paletteColors.ts';
import { ShadcnThemeBridge } from './ShadcnThemeBridge.tsx';
import type { ThemeFont } from './themes.ts';

/** Pure theme wiring shared by `AppThemeProvider` and Storybook: no host atoms. */
export const ThemeShell: FC<{
  readonly colors: ThemeColors;
  readonly font: ThemeFont;
  readonly children: ReactNode;
}> = ({ colors, font, children }) => (
  <>
    <ShadcnThemeBridge colors={colors} font={font} />
    {/* The one toast host, mounted above the children so toasts raised during startup show. */}
    <Toaster position="top-center" theme={colors.mode} />
    {children}
  </>
);
