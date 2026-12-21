// @vitest-environment happy-dom
import { runInThisContext } from 'node:vm';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { makePaintBootstrapScript } from './paintBootstrap.ts';
import { writePaintThemeSettings } from './themePaintCache.ts';
import { THEME_PAINT_COLORS } from './themes.ts';
import { resolveThemeSettings } from './themeSettings.ts';

const paintBootstrapScript = makePaintBootstrapScript(JSON.stringify(THEME_PAINT_COLORS));

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('style');
  document.documentElement.classList.remove('dark');
  delete document.body.dataset.vscodeThemeKind;
  vi.unstubAllGlobals();
});

describe('startup paint', () => {
  it('paints the default light palette without a cache on a light system', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.style.getPropertyValue('--background')).toBe(
      THEME_PAINT_COLORS['default-light'].shadcn.background,
    );
  });

  it('paints the cached slot for the current system mode', () => {
    writePaintThemeSettings(resolveThemeSettings({ lightTheme: 'mira-light', darkTheme: 'mira-dark' }));
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('oklch(0.68 0.173 253.301)');
  });

  it('uses a safe default when the cache is invalid', () => {
    localStorage.setItem('hoa-desktop-theme', '{bad');
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('CSS', { supports: () => true });
    expect(() => {
      runInThisContext(paintBootstrapScript);
    }).not.toThrow();
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe(
      THEME_PAINT_COLORS['default-dark'].shadcn.primary,
    );
  });

  it('paints a settings-only cache created by an older version', () => {
    localStorage.setItem(
      'hoa-desktop-theme',
      JSON.stringify({ lightTheme: 'latte', darkTheme: 'mocha', paintedSlot: 'light' }),
    );
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.style.getPropertyValue('--background')).toBe(
      THEME_PAINT_COLORS.latte.shadcn.background,
    );
  });

  it('falls back when an old cache has a palette in the wrong slot', () => {
    localStorage.setItem('hoa-desktop-theme', JSON.stringify({ lightTheme: 'mocha', paintedSlot: 'light' }));
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.style.getPropertyValue('--background')).toBe(
      THEME_PAINT_COLORS['default-light'].shadcn.background,
    );
  });

  it('uses current palette colors when a cache contains older color values', () => {
    localStorage.setItem(
      'hoa-desktop-theme',
      JSON.stringify({
        lightTheme: 'mira-light',
        paintedSlot: 'light',
        lightColors: { background: '#123456' },
      }),
    );
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.style.getPropertyValue('--background')).toBe(
      THEME_PAINT_COLORS['mira-light'].shadcn.background,
    );
  });

  it('uses the current VS Code theme kind and background when matching', () => {
    writePaintThemeSettings(resolveThemeSettings({ paintedSlot: 'dark' }));
    document.body.dataset.vscodeThemeKind = 'vscode-high-contrast-light';
    document.documentElement.style.setProperty('--vscode-sideBar-background', '#eeeeee');
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.backgroundColor).toBe('#eeeeee');
  });

  it('paints the VS Code font before React mounts when matching the Host theme', () => {
    document.body.dataset.vscodeThemeKind = 'vscode-dark';
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.style.getPropertyValue('--hoa-font-family')).toBe('var(--vscode-font-family)');
    expect(document.documentElement.style.getPropertyValue('--hoa-font-size')).toBe('var(--vscode-font-size)');
    const editorSize = 'var(--vscode-editor-font-size, var(--vscode-font-size))';
    for (const variable of [
      '--hoa-chat-font-size',
      '--hoa-chat-font-size-narrow',
      '--hoa-composer-font-size',
      '--hoa-composer-font-size-narrow',
    ]) {
      expect(document.documentElement.style.getPropertyValue(variable)).toBe(editorSize);
    }
    expect(document.documentElement.style.getPropertyValue('--hoa-font-mono')).toBe('var(--vscode-editor-font-family)');
  });

  it('paints the desktop default chat size at every width in VS Code when matching is disabled', () => {
    writePaintThemeSettings(resolveThemeSettings({ paintedSlot: 'dark' }), false);
    document.body.dataset.vscodeThemeKind = 'vscode-dark';
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.style.getPropertyValue('--hoa-chat-font-size')).toBe('14px');
    expect(document.documentElement.style.getPropertyValue('--hoa-chat-font-size-narrow')).toBe('14px');
    expect(document.documentElement.style.getPropertyValue('--hoa-composer-font-size')).toBe('12px');
    expect(document.documentElement.style.getPropertyValue('--hoa-composer-font-size-narrow')).toBe('14px');
    expect(document.documentElement.style.getPropertyValue('--hoa-font-mono')).toBe('');
  });

  it('uses the host slot and cached palette when matching is disabled', () => {
    writePaintThemeSettings(resolveThemeSettings({ lightTheme: 'mira-light', paintedSlot: 'dark' }), false);
    document.body.dataset.vscodeThemeKind = 'vscode-light';
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('oklch(0.518 0.253 323.949)');
  });
});
