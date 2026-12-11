// @vitest-environment happy-dom
import { runInThisContext } from 'node:vm';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { paintBootstrapScript } from './paintBootstrap.ts';
import { writePaintThemeSettings } from './themePaintCache.ts';
import { resolveThemeSettings } from './themeSettings.ts';

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('style');
  document.documentElement.classList.remove('dark');
  delete document.body.dataset.vscodeThemeKind;
  vi.unstubAllGlobals();
});

describe('startup paint', () => {
  it('paints the cached slot for the current system mode', () => {
    writePaintThemeSettings(resolveThemeSettings({ lightTheme: 'mira-light', darkTheme: 'mira-dark' }));
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('oklch(0.452 0.211 324.591)');
  });

  it('leaves the fallback intact when the cache is invalid', () => {
    localStorage.setItem('hoa-desktop-theme', '{bad');
    expect(() => {
      runInThisContext(paintBootstrapScript);
    }).not.toThrow();
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('');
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

  it('uses the host slot and cached palette when matching is disabled', () => {
    writePaintThemeSettings(resolveThemeSettings({ lightTheme: 'mira-light', paintedSlot: 'dark' }), false);
    document.body.dataset.vscodeThemeKind = 'vscode-light';
    vi.stubGlobal('CSS', { supports: () => true });
    runInThisContext(paintBootstrapScript);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('oklch(0.518 0.253 323.949)');
  });
});
