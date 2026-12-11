// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, describe, expect, it } from 'vitest';

import { clearHubWire, hubWireEntries, recordHubWire } from '../../host/hubWireLog.ts';
import { HubTab } from './HubTab.tsx';

afterEach(() => {
  cleanup();
  clearHubWire();
});

const registry = AtomRegistry.make();

const mount = () =>
  render(
    <RegistryContext.Provider value={registry}>
      <HubTab />
    </RegistryContext.Provider>,
  );

describe('HubTab Clear (MUI and shadcn buttons side by side)', () => {
  it('renders both buttons disabled while the hub wire log is empty', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Clear' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Clear (shadcn)' }).hasAttribute('disabled')).toBe(true);
  });

  it.each(['Clear', 'Clear (shadcn)'])('%s empties the hub wire log', name => {
    mount();
    act(() => {
      recordHubWire('sent', { type: 'register' });
    });
    expect(hubWireEntries()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name }));
    expect(hubWireEntries()).toHaveLength(0);
  });
});
