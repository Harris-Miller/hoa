// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

import { ProvidersStartupMount } from './ProvidersStartupMount.tsx';

const controls = vi.hoisted(() => ({ confirming: false }));

vi.mock('../../atoms/boundHarnessAtoms.ts', () => ({ showProvidersOnStartupAtom: {} }));
vi.mock('@effect/atom-react', () => ({ useAtom: () => [true, vi.fn()] }));
vi.mock('./providerUi.tsx', () => ({
  ProviderEnabledSwitch: () => null,
  ProviderPrimaryAction: () => null,
  useProviderControls: () => ({ confirming: controls.confirming, dialog: null, providers: [], request: vi.fn() }),
}));
vi.mock('./VscodeExtensionRow.tsx', () => ({ VscodeExtensionRow: () => null }));
vi.mock('./ProviderItem.tsx', () => ({ ProviderItem: () => null }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  controls.confirming = false;
});

const focusOutside = () => {
  vi.useFakeTimers();
  // MUI only enforces focus while the document itself has focus; happy-dom reports false.
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  render(<ProvidersStartupMount />);
  const outside = document.body.appendChild(document.createElement('button'));
  act(() => {
    outside.focus();
    vi.advanceTimersByTime(200);
  });
  return outside;
};

describe('ProvidersStartupMount focus containment', () => {
  it('pulls external focus back into the modal normally', () => {
    const outside = focusOutside();
    assert.notStrictEqual(document.activeElement, outside);
    assert.isTrue(screen.getByRole('dialog').closest('[role=presentation]')?.contains(document.activeElement));
  });

  it('lets focus live outside while the nested confirmation is open', () => {
    controls.confirming = true;
    const outside = focusOutside();
    assert.strictEqual(document.activeElement, outside);
  });
});
