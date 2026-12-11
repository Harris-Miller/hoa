// @vitest-environment happy-dom
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ShadcnThemeBridge } from './ShadcnThemeBridge.tsx';
import { createAppTheme, DEFAULT_DARK_COLORS } from './themes.ts';

afterEach(cleanup);

const theme = createAppTheme(DEFAULT_DARK_COLORS);

describe('ShadcnThemeBridge', () => {
  it('publishes the MUI palette as shadcn variables and the dark class, and removes them on unmount', () => {
    const root = document.documentElement;
    const { unmount } = render(
      <ThemeProvider theme={theme}>
        <ShadcnThemeBridge />
      </ThemeProvider>,
    );
    expect(root.style.getPropertyValue('--primary')).toBe(theme.palette.primary.main);
    expect(root.style.getPropertyValue('--background')).toBe(theme.palette.background.default);
    expect(root.classList.contains('dark')).toBe(true);
    unmount();
    expect(root.style.getPropertyValue('--primary')).toBe('');
    expect(root.classList.contains('dark')).toBe(false);
  });
});
