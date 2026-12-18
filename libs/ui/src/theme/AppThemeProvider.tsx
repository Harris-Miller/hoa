import { useAtomValue } from '@effect/atom-react';
import type { FC, ReactNode } from 'react';

import { effectiveThemeAtom } from '../atoms/boundHarnessAtoms.ts';
import { colorsOf, muiThemeOf } from './effectiveTheme.ts';
import { ThemeShell } from './ThemeShell.tsx';

export const AppThemeProvider: FC<{ readonly children: ReactNode }> = ({ children }) => {
  const effectiveTheme = useAtomValue(effectiveThemeAtom);

  return (
    <ThemeShell colors={colorsOf(effectiveTheme)} theme={muiThemeOf(effectiveTheme)}>
      {children}
    </ThemeShell>
  );
};
