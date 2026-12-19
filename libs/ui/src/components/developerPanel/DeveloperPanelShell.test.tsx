// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect, Layer } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { appendRpcWireEntry } from '../../atoms/rpcWireLog.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';

bindHostRuntime(createHostRuntime(Layer.mergeAll(mockHostLayer)));
const { DeveloperPanelShell } = await import('./DeveloperPanelShell.tsx');

const mocks = vi.hoisted(() => ({ copied: [] as string[], failCopy: false }));

vi.mock('../../host/writeTextToClipboard.ts', () => ({
  writeTextToClipboard: (text: string) =>
    mocks.failCopy
      ? Effect.fail(new Error('clipboard denied'))
      : Effect.sync(() => {
          mocks.copied.push(text);
        }),
}));

beforeEach(() => {
  mocks.copied = [];
  mocks.failCopy = false;
});

afterEach(cleanup);

const request = (id: number, tag: string, payload: unknown) => ({ _tag: 'Request', id, payload, tag });

const mount = (options?: { readonly seed?: boolean; readonly onCopyError?: (error: unknown) => void }) => {
  const registry = AtomRegistry.make();
  if (options?.seed !== false) {
    appendRpcWireEntry(registry, 'codex-acp', {
      direction: 'out',
      id: 'a',
      message: request(1, 'initialize', { protocolVersion: 1 }),
      receivedAt: 0,
    });
    appendRpcWireEntry(registry, 'codex-acp', {
      direction: 'out',
      id: 'b',
      message: request(2, 'session/prompt', { prompt: [], sessionId: 'sess-1' }),
      receivedAt: 1,
    });
  }
  render(
    <RegistryContext.Provider value={registry}>
      <DeveloperPanelShell
        extraTabs={[{ content: <p>host diagnostics</p>, id: 'host-extra', label: 'Host extra' }]}
        onClose={vi.fn()}
        onCopyError={options?.onCopyError ?? vi.fn()}
      />
    </RegistryContext.Provider>,
  );
  return { registry };
};

describe('DeveloperPanelShell tabs', () => {
  it('lists every built-in tab plus host extra tabs, with the RPC wire tab selected first', () => {
    mount();
    const names = screen.getAllByRole('tab').map(tab => tab.textContent);
    expect(names.slice(0, 2)).toEqual(['RPC wire', 'Provider State']);
    expect(names).toContain('Theme playground');
    expect(names.at(-1)).toBe('Host extra');
    expect(screen.getByRole('tab', { name: 'RPC wire' }).getAttribute('aria-selected')).toBe('true');
  });

  it('switches to a host extra tab by click and shows its content', () => {
    mount();
    expect(screen.queryByText('host diagnostics')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Host extra' }));
    expect(screen.getByRole('tab', { name: 'Host extra' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('host diagnostics')).toBeDefined();
  });

  it('activates a tab when keyboard navigation focuses it, and keeps only the selected tab in the tab order', () => {
    mount();
    const wire = screen.getByRole('tab', { name: 'RPC wire' });
    const providers = screen.getByRole('tab', { name: 'Provider State' });
    expect(wire.getAttribute('tabindex')).toBe('0');
    expect(providers.getAttribute('tabindex')).toBe('-1');

    act(() => {
      providers.focus();
    });

    expect(providers.getAttribute('aria-selected')).toBe('true');
    expect(wire.getAttribute('aria-selected')).toBe('false');
  });
});

describe('DeveloperPanelShell RPC wire tab', () => {
  it('says so when there is no RPC traffic', () => {
    mount({ seed: false });
    expect(screen.getByText('No RPC traffic yet.')).toBeDefined();
  });

  it('lists entries, narrows them with the Tag filter, and counts what is shown', async () => {
    mount();
    expect(screen.getByText('2 / 2 shown')).toBeDefined();
    expect(screen.getByText(/→ initialize/)).toBeDefined();

    fireEvent.click(screen.getByRole('combobox', { name: 'Tag' }));
    const option = await screen.findByRole('option', { name: 'initialize' });
    fireEvent.pointerDown(option);
    fireEvent.mouseDown(option);
    fireEvent.pointerUp(option);
    fireEvent.mouseUp(option);
    fireEvent.click(option);

    await waitFor(() => {
      expect(screen.getByText('1 / 2 shown')).toBeDefined();
    });
    expect(screen.queryByText(/→ session\/prompt/)).toBeNull();
  });

  it('reveals the message on expand and copies it', async () => {
    mount();
    fireEvent.click(screen.getByText(/→ initialize/));
    expect(screen.getByText(/"protocolVersion": 1/)).toBeDefined();

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'copy' })[0]);
      await Promise.resolve();
    });
    expect(mocks.copied).toHaveLength(1);
    expect(mocks.copied[0]).toContain('"launchTarget": "codex-acp"');
  });

  it('reports a clipboard failure through onCopyError', async () => {
    mocks.failCopy = true;
    const onCopyError = vi.fn();
    mount({ onCopyError });
    fireEvent.click(screen.getAllByRole('button', { name: 'copy' })[0]);
    await waitFor(() => {
      expect(onCopyError).toHaveBeenCalledTimes(1);
    });
  });
});
