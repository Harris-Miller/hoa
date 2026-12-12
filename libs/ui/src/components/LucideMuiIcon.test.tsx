// @vitest-environment happy-dom
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, render } from '@testing-library/react';
import { Settings } from 'lucide-react';
import { afterEach, describe, expect, it } from 'vitest';

import { themes } from '../theme/themes.ts';
import { LucideMuiIcon } from './LucideMuiIcon.tsx';

afterEach(cleanup);

describe('LucideMuiIcon sizing', () => {
  it('uses compact defaults and respects explicit sizes', () => {
    const { container } = render(
      <ThemeProvider theme={themes['default-dark']}>
        <LucideMuiIcon icon={Settings} fontSize="small" />
        <LucideMuiIcon icon={Settings} />
        <LucideMuiIcon icon={Settings} sx={{ fontSize: 28 }} />
        <span style={{ fontSize: 19 }}>
          <LucideMuiIcon icon={Settings} fontSize="inherit" />
        </span>
      </ThemeProvider>,
    );
    const icons = container.querySelectorAll('svg');
    expect(getComputedStyle(icons[0]).fontSize).toBe('14px');
    expect(getComputedStyle(icons[1]).fontSize).toBe('16px');
    expect(getComputedStyle(icons[2]).fontSize).toBe('28px');
    expect(getComputedStyle(icons[3]).fontSize).toBe('19px');
  });
});
