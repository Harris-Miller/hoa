// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

import { ProvidersStartupMount } from './ProvidersStartupMount.tsx';

const state = vi.hoisted(() => ({ setShow: vi.fn(), show: true }));

vi.mock('../../atoms/boundHarnessAtoms.ts', () => ({ showProvidersOnStartupAtom: {} }));
vi.mock('@effect/atom-react', () => ({ useAtom: () => [state.show, state.setShow] }));
vi.mock('./providerUi.tsx', () => ({
  ProviderEnabledSwitch: () => null,
  ProviderPrimaryAction: () => null,
}));
vi.mock('./useProviderControls.tsx', () => ({
  useProviderControls: () => ({ confirming: false, dialog: null, providers: [], request: vi.fn() }),
}));
vi.mock('./VscodeExtensionRow.tsx', () => ({ VscodeExtensionRow: () => null }));
vi.mock('./ProviderItem.tsx', () => ({ ProviderItem: () => null }));

afterEach(() => {
  cleanup();
  state.show = true;
  state.setShow.mockReset();
});

describe('ProvidersStartupMount', () => {
  it('shows the modal while the preference is on and Continue closes it', () => {
    render(<ProvidersStartupMount />);
    assert.isDefined(screen.getByRole('dialog', { name: 'Providers' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    assert.isNull(screen.queryByRole('dialog'));
  });

  it('renders nothing when the preference is off', () => {
    state.show = false;
    render(<ProvidersStartupMount />);
    assert.isNull(screen.queryByRole('dialog'));
  });

  it('"Don\'t show me again" stores the inverse preference', () => {
    render(<ProvidersStartupMount />);
    fireEvent.click(screen.getByRole('checkbox', { name: "Don't show me again" }));
    assert.isTrue(state.setShow.mock.calls.some(([next]) => next === false));
  });
});
