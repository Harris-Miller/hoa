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

describe('HubTab Clear', () => {
  it('is disabled while the hub wire log is empty', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Clear' }).hasAttribute('disabled')).toBe(true);
  });

  it('empties the hub wire log', () => {
    mount();
    act(() => {
      recordHubWire('sent', { type: 'register' });
    });
    expect(hubWireEntries()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(hubWireEntries()).toHaveLength(0);
  });
});
