// @vitest-environment happy-dom
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { theme } from '../theme/themes.ts';
import { VscodeExtensionSettingsSection } from './VscodeExtensionSettingsSection.tsx';

const availability = vi.hoisted(() => ({ current: { _tag: 'Hidden' } as unknown }));

vi.mock('./providers/vscodeExtensionShared.tsx', () => ({
  useVscodeExtensionAvailability: () => availability.current,
  useInstallVscodeExtension: () => ({ install: vi.fn(), installed: false, installing: false }),
  ManualInstallSteps: () => null,
  RELOAD_WINDOW_NOTE: 'Reload window',
}));

afterEach(() => {
  cleanup();
  availability.current = { _tag: 'Hidden' };
});

const renderSection = () =>
  render(
    <ThemeProvider theme={theme}>
      <VscodeExtensionSettingsSection />
    </ThemeProvider>,
  );

describe('VscodeExtensionSettingsSection', () => {
  it('shows the installer in its own section when available', () => {
    availability.current = {
      _tag: 'Ready',
      state: 'not-installed',
      bundled: { version: '1.2.3', path: '/extension.vsix' },
    };
    renderSection();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('VS Code');
    expect(screen.getByRole('button', { name: 'Install' })).toBeTruthy();
  });

  it('renders nothing when unavailable', () => {
    const { container } = renderSection();
    expect(container.textContent).toBe('');
  });
});
