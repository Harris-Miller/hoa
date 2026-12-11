// @vitest-environment happy-dom
import Button from '@mui/material/Button';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { themes } from './themes.ts';

afterEach(cleanup);

describe('shadcn geometry defaults', () => {
  it('uses the four pixel spacing scale and compact button geometry', () => {
    const theme = themes['default-light'];
    expect(theme.spacing(1)).toBe('4px');
    const { getByRole } = render(
      <ThemeProvider theme={theme}>
        <Button>Action</Button>
      </ThemeProvider>,
    );
    const style = getComputedStyle(getByRole('button'));
    expect(style.minHeight).toBe('28px');
    expect(style.paddingLeft).toBe('8px');
    expect(style.fontSize).toBe('12px');
  });
});
