import { useAtomValue } from '@effect/atom-react';
import { StyledEngineProvider, ThemeProvider } from '@mui/material/styles';
import type { FC, ReactNode } from 'react';

import { effectiveThemeAtom } from '../atoms/boundHarnessAtoms.ts';
import { colorsOf, muiThemeOf } from './effectiveTheme.ts';
import { ShadcnThemeBridge } from './ShadcnThemeBridge.tsx';

export const AppThemeProvider: FC<{ readonly children: ReactNode }> = ({ children }) => {
  const effectiveTheme = useAtomValue(effectiveThemeAtom);

  return (
    // `enableCssLayer` puts MUI/Emotion styles in the `mui` cascade layer so Tailwind utilities (layer order in
    // styles/globals.css) can override them; see ADR 0020.
    <StyledEngineProvider enableCssLayer>
      <ThemeProvider noSsr theme={muiThemeOf(effectiveTheme)}>
        <ShadcnThemeBridge colors={colorsOf(effectiveTheme)} />
        {children}
      </ThemeProvider>
    </StyledEngineProvider>
  );
};
