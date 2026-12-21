// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ShadcnThemeBridge } from './ShadcnThemeBridge.tsx';
import { DEFAULT_DARK_COLORS, DEFAULT_THEME_FONT, THEME_COLORS } from './themes.ts';

afterEach(cleanup);

describe('ShadcnThemeBridge', () => {
  it('publishes semantic colors and the dark class, and removes them on unmount', () => {
    const root = document.documentElement;
    const { unmount } = render(<ShadcnThemeBridge colors={DEFAULT_DARK_COLORS} font={DEFAULT_THEME_FONT} />);
    expect(root.style.getPropertyValue('--primary')).toBe(DEFAULT_DARK_COLORS.shadcn.primary);
    expect(root.style.getPropertyValue('--background')).toBe(DEFAULT_DARK_COLORS.shadcn.background);
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.style.getPropertyValue('--hoa-font-family')).toBe(DEFAULT_THEME_FONT.family);
    expect(root.style.getPropertyValue('--hoa-font-size')).toBe('16px');
    expect(root.style.getPropertyValue('--hoa-chat-font-size')).toBe('14px');
    expect(root.style.getPropertyValue('--hoa-chat-font-size-narrow')).toBe('16px');
    expect(root.style.getPropertyValue('--hoa-composer-font-size')).toBe('12px');
    expect(root.style.getPropertyValue('--hoa-composer-font-size-narrow')).toBe('14px');
    expect(root.style.getPropertyValue('--hoa-font-mono')).toBe(DEFAULT_THEME_FONT.monoFamily);
    unmount();
    expect(root.style.getPropertyValue('--hoa-composer-font-size')).toBe('');
    expect(root.style.getPropertyValue('--hoa-font-mono')).toBe('');
    expect(root.style.getPropertyValue('--hoa-chat-font-size')).toBe('');
    expect(root.style.getPropertyValue('--hoa-chat-font-size-narrow')).toBe('');
    expect(root.style.getPropertyValue('--primary')).toBe('');
    expect(root.classList.contains('dark')).toBe(false);
  });

  it('uses the distinct secondary and input colors of Mira Dark', () => {
    render(<ShadcnThemeBridge colors={THEME_COLORS['mira-dark']} font={DEFAULT_THEME_FONT} />);
    expect(document.documentElement.style.getPropertyValue('--secondary')).toBe('oklch(0.318 0.007 274.747)');
    expect(document.documentElement.style.getPropertyValue('--input')).toBe('oklch(0.293 0.006 271.223)');
  });
});

describe('semantic status colors', () => {
  it('are required per theme and published by the bridge', () => {
    for (const colors of Object.values(THEME_COLORS)) {
      for (const key of [
        'destructiveForeground',
        'info',
        'infoForeground',
        'success',
        'successForeground',
        'warning',
        'warningForeground',
      ] as const) {
        expect(colors.shadcn[key]).toBeTruthy();
      }
    }
    render(<ShadcnThemeBridge colors={THEME_COLORS['mira-dark']} font={DEFAULT_THEME_FONT} />);
    const { style } = document.documentElement;
    expect(style.getPropertyValue('--success')).toBe('#34d399');
    expect(style.getPropertyValue('--destructive-foreground')).toBe(
      THEME_COLORS['mira-dark'].shadcn.destructiveForeground,
    );
  });

  it('derives from the theme palette, so a distinct theme gets distinct values', () => {
    expect(THEME_COLORS.dracula.shadcn.success).toBe('#50fa7b');
    expect(THEME_COLORS['github-light'].shadcn.warning).not.toBe(THEME_COLORS.dracula.shadcn.warning);
  });
});
