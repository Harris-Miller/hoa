import { ThemeProvider } from '@mui/material/styles';
// @vitest-environment happy-dom
import Switch from '@mui/material/Switch';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { themes } from './themes.ts';

afterEach(cleanup);

describe('Switch geometry', () => {
  for (const [name, theme] of Object.entries(themes)) {
    it(`uses the demo's small and default geometry in ${name}`, () => {
      const { container } = render(
        <ThemeProvider theme={theme}>
          <Switch checked size="small" />
          <Switch checked size="medium" />
        </ThemeProvider>,
      );
      const roots = container.querySelectorAll('.MuiSwitch-root');
      expect(roots).toHaveLength(2);
      for (const [index, root] of Array.from(roots).entries()) {
        const base = root.querySelector('.MuiSwitch-switchBase')!;
        const thumb = root.querySelector('.MuiSwitch-thumb')!;
        const input = root.querySelector('.MuiSwitch-input')!;
        expect(getComputedStyle(root).width).toBe(index === 0 ? '24px' : '28px');
        expect(getComputedStyle(root).height).toBe(index === 0 ? '14px' : '16.6px');
        expect(getComputedStyle(root).padding).toBe('0px');
        expect(getComputedStyle(base).padding).toBe(index === 0 ? '1px' : '1.3px');
        expect(getComputedStyle(base).transform).toBe(index === 0 ? 'translateX(10px)' : 'translateX(11.4px)');
        expect(getComputedStyle(thumb).width).toBe(index === 0 ? '12px' : '14px');
        expect(getComputedStyle(thumb).height).toBe(index === 0 ? '12px' : '14px');
        expect(getComputedStyle(input).height).toBe('28px');
        expect(getComputedStyle(input).transform).toBe(
          index === 0 ? 'translate(-10px, -50%)' : 'translate(-11.4px, -50%)',
        );
      }
    });
  }
});
