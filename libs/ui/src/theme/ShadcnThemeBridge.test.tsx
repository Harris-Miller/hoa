// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ShadcnThemeBridge } from './ShadcnThemeBridge.tsx';
import { DEFAULT_DARK_COLORS } from './themes.ts';

afterEach(cleanup);

describe('ShadcnThemeBridge', () => {
  it('publishes semantic colors and the dark class, and removes them on unmount', () => {
    const root = document.documentElement;
    const { unmount } = render(<ShadcnThemeBridge colors={DEFAULT_DARK_COLORS} />);
    expect(root.style.getPropertyValue('--primary')).toBe(DEFAULT_DARK_COLORS.primaryMain);
    expect(root.style.getPropertyValue('--background')).toBe(DEFAULT_DARK_COLORS.bgDefault);
    expect(root.classList.contains('dark')).toBe(true);
    unmount();
    expect(root.style.getPropertyValue('--primary')).toBe('');
    expect(root.classList.contains('dark')).toBe(false);
  });
});
