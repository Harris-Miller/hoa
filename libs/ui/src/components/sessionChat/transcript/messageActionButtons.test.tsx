// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { initialBackendHarnessSnapshot, initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { emptySessionTranscript } from '@lib/orchestration/harness/sessionUpdateReducer';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { selectedAtom } from '../../../atoms/backendState.atoms.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';

const calls: { readonly kind: string; readonly arg: unknown }[] = [];
vi.mock('@effect/atom-react', async importOriginal => {
  const actual = await importOriginal<typeof import('@effect/atom-react')>();
  return {
    ...actual,
    useAtomSet: (atom: { readonly label?: readonly string[] }) => (arg: unknown) => {
      calls.push({ arg, kind: atom.label?.[0] ?? 'atomFn' });
      return Promise.resolve();
    },
  };
});

bindHostRuntime(createHostRuntime(mockHostLayer));
const { EditFromHereButton } = await import('./EditFromHereButton.tsx');
const { UserMessageView } = await import('./chatItems/UserMessageView.tsx');

afterEach(() => {
  cleanup();
  calls.length = 0;
});

const setup = (options: { readonly rewind?: boolean; readonly running?: boolean } = {}) => {
  const registry = AtomRegistry.make();
  const transcript = {
    ...emptySessionTranscript(),
    items: [
      { id: 'user', kind: 'user_message' as const, text: 'hello' },
      { id: 'agent', kind: 'agent_message' as const, text: 'hi', fromWire: true as const },
    ],
    messageIndices: new Map([
      ['user', 0],
      ['agent', 1],
      ['agent-2', 1],
    ]),
    cursors: new Map([
      [
        'cursor',
        { anchor: { type: 'user_message' as const, messageId: 'user', position: 'before' as const }, rewindable: true },
      ],
    ]),
  };
  updateHarnessSnapshot(registry, 'claude-agent-acp', () => ({
    ...initialBackendHarnessSnapshot(),
    agentCapabilities: {
      ...initialBackendHarnessSnapshot().agentCapabilities,
      sessionFork: true,
      sessionRewind: options.rewind ?? true,
    },
    sessions: {
      s1: {
        ...initialSessionSnapshot('s1', 'active'),
        cwd: '/proj',
        transcript,
        ...(options.running === true ? { pendingClientRequest: 'prompt' as const } : {}),
      },
    },
  }));
  registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
  return registry;
};

const mount = (registry: AtomRegistry.AtomRegistry, ui: React.ReactNode) =>
  render(<RegistryContext.Provider value={registry}>{ui}</RegistryContext.Provider>);

describe('EditFromHereButton', () => {
  it('calls the atom only after confirming', () => {
    mount(setup(), <EditFromHereButton itemId="user" />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit from here' }));
    assert.lengthOf(calls, 0);
    assert.isNotNull(screen.queryByText(/everything after it will be removed from the transcript/));
    assert.isNotNull(screen.queryByText(/appended to the Composer/));
    fireEvent.click(screen.getByRole('button', { name: 'Rewind' }));
    assert.deepStrictEqual(calls[0]?.arg, {
      cursorId: 'cursor',
      itemId: 'user',
      launchTarget: 'claude-agent-acp',
      sessionId: 's1',
    });
  });

  it('does not call the atom on cancel', () => {
    mount(setup(), <EditFromHereButton itemId="user" />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit from here' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.lengthOf(calls, 0);
  });

  it('is hidden while a turn runs, without capability, or on an agent message', () => {
    for (const [registry, id] of [
      [setup({ running: true }), 'user'],
      [setup({ rewind: false }), 'user'],
      [setup(), 'agent'],
    ] as const) {
      const { unmount } = mount(registry, <EditFromHereButton itemId={id} />);
      assert.isNull(screen.queryByRole('button', { name: 'Edit from here' }));
      unmount();
    }
  });
});

describe('UserMessageView footer', () => {
  const view = (item: {
    readonly images?: { readonly mimeType: string; readonly name: string }[];
    readonly text: string;
  }) => <UserMessageView availableCommands={[]} item={{ id: 'user', kind: 'user_message', ...item }} />;

  it('offers Edit from here but no copy on an image-only message', () => {
    mount(setup(), view({ images: [{ mimeType: 'image/png', name: 'a.png' }], text: '' }));
    assert.isNotNull(screen.queryByRole('button', { name: 'Edit from here' }));
    assert.isNull(screen.queryByRole('button', { name: /copy/i }));
  });

  it('keeps copy and Edit from here on a text message', () => {
    mount(setup(), view({ text: 'hello' }));
    assert.isNotNull(screen.queryByRole('button', { name: 'Edit from here' }));
    assert.isNotNull(screen.queryByRole('button', { name: /copy/i }));
  });
});
