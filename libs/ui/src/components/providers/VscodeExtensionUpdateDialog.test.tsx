// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { VscodeExtensionUpdateDialog } from './VscodeExtensionUpdateDialog.tsx';

const state = vi.hoisted(() => ({
  availability: { _tag: 'Hidden' } as unknown,
  install: vi.fn(() => Promise.resolve()),
}));

vi.mock('@effect/atom-react', () => ({
  useAtomSet: (atom: unknown) => (atom === 'install' ? state.install : vi.fn()),
  useAtomValue: () => undefined,
}));

vi.mock('../../atoms/boundHarnessAtoms.ts', () => ({
  installVscodeExtensionAtomFn: 'install',
  skippedExtensionVersionAtom: 'skipped',
}));

vi.mock('./ManualInstallSteps.tsx', () => ({ ManualInstallSteps: () => null }));
vi.mock('./useVscodeExtension.ts', () => ({
  useVscodeExtensionAvailability: () => state.availability,
  failureMessage: String,
  RELOAD_WINDOW_NOTE: 'Reload window',
}));

afterEach(() => {
  cleanup();
  state.availability = { _tag: 'Hidden' };
});

const ready = (installed: string, bundled = '0.2.0') => ({
  _tag: 'Ready',
  installed,
  state: 'outdated',
  bundled: { version: bundled, path: '/e.vsix' },
});

const renderDialog = () => render(<VscodeExtensionUpdateDialog />);

describe('VscodeExtensionUpdateDialog', () => {
  it('says newer, older, or merely different depending on what is known', () => {
    state.availability = ready('0.1.0');
    renderDialog();
    expect(screen.getByText(/newer than the v0\.1\.0 installed/)).toBeTruthy();
    cleanup();

    state.availability = ready('0.3.0');
    renderDialog();
    expect(screen.getByText(/older than the v0\.3\.0 installed/)).toBeTruthy();
    cleanup();

    state.availability = ready('garbage');
    renderDialog();
    expect(screen.getByText(/different from the vgarbage installed/)).toBeTruthy();
  });

  it('keeps its wording after install refreshes availability to the same version', async () => {
    state.availability = ready('0.1.0');
    const view = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    state.availability = { ...ready('0.2.0'), state: 'up-to-date' };
    view.rerender(<VscodeExtensionUpdateDialog />);
    expect(await screen.findByText(/Installed v0\.2\.0/)).toBeTruthy();
    expect(screen.getByText(/newer than the v0\.1\.0 installed/)).toBeTruthy();
    expect(screen.queryByText(/newer than the v0\.2\.0/)).toBeNull();
  });

  const pending: (() => void)[] = [];
  it('Escape and Not now close an idle offer, but Escape is ignored while installing', async () => {
    state.availability = ready('0.1.0');
    state.install.mockReturnValueOnce(
      new Promise<void>(resolve => {
        pending.push(resolve);
      }),
    );
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    cleanup();
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
