// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach, vi } from 'vitest';

import { CODEX, installFakeAgent, installFakeHub } from '../../../atoms/fakeAgent.testing.ts';
import { updateHarnessSnapshot } from '../../../atoms/harnessSnapshot.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { beginMcp } from '../../../host/hubSessions.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { renderInSessionChatSurface } from '../sessionChatSurface.testing.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('../useSessionChatSurface.tsx');
const { SessionActionsStrip } = await import('./SessionActionsStrip.tsx');

afterEach(cleanup);

const HANDOFF_ON = { appOrchestratedAgentsEnabled: true } as const;

const gatedSession = {
  cwd: '/proj',
  transcript: {
    items: [{ id: 'u1', kind: 'user_message', startedAt: 1, text: 'hello' }],
    cursors: new Map(),
    messageIndices: new Map<string, number>(),
    toolCallIndices: new Map<string, number>(),
  },
} as const;

const mount = (
  options: Parameters<typeof renderInSessionChatSurface>[1],
  callbacks: { readonly onRequestHandoff?: () => void } = {},
) =>
  renderInSessionChatSurface(
    <SessionChatSurfaceProvider onClientError={() => undefined}>
      <SessionActionsStrip onRequestHandoff={callbacks.onRequestHandoff ?? (() => undefined)} />
    </SessionChatSurfaceProvider>,
    options,
  );

describe('SessionActionsStrip', () => {
  it.effect('shows a read-only cwd label when the host gives no aboveComposer', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ session: gatedSession });
      assert.isNotNull(screen.getByText('proj'));
      registry.dispose();
    }),
  );

  it.effect('hides Handoff while Experimental: Handoff is off (the default)', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ session: gatedSession });
      assert.isNull(screen.queryByRole('button', { name: 'Handoff' }));
      assert.isNotNull(screen.getByRole('button', { name: 'Fork' }));
      registry.dispose();
    }),
  );

  it.effect('disables Handoff and Fork when their gates are false', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ settings: HANDOFF_ON });
      assert.strictEqual(screen.getByRole('button', { name: 'Handoff' }).getAttribute('aria-disabled'), 'true');
      assert.strictEqual(screen.getByRole('button', { name: 'Fork' }).getAttribute('aria-disabled'), 'true');
      registry.dispose();
    }),
  );

  it.effect('keeps unavailable Fork and Handoff focusable, described by their reason, and inert on click', () =>
    Effect.gen(function* () {
      const onRequestHandoff = vi.fn();
      const { registry } = yield* mount({ settings: HANDOFF_ON }, { onRequestHandoff });
      const fork = screen.getByRole('button', { name: 'Fork' });
      const handoff = screen.getByRole('button', { name: 'Handoff' });
      assert.isFalse(fork.hasAttribute('disabled'));
      fork.focus();
      assert.strictEqual(document.activeElement, fork);
      assert.include(document.getElementById(fork.getAttribute('aria-describedby') ?? '')?.textContent, 'cannot fork');
      assert.strictEqual(
        document.getElementById(handoff.getAttribute('aria-describedby') ?? '')?.textContent,
        'The hub client has not started.',
      );
      fireEvent.click(fork);
      fireEvent.click(handoff);
      assert.strictEqual(onRequestHandoff.mock.calls.length, 0);
      assert.isNull(screen.queryByText('Fork session'));
      registry.dispose();
    }),
  );

  it.effect('names why Fork and Handoff are unavailable in their tooltips', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ settings: HANDOFF_ON });
      assert.isNotNull(screen.getByText('Agent cannot fork sessions'));
      assert.isNotNull(screen.getByText('The hub client has not started.'));
      registry.dispose();
    }),
  );

  it.effect('Handoff calls onRequestHandoff when its gate is open', () =>
    Effect.gen(function* () {
      const onRequestHandoff = vi.fn();
      yield* installFakeHub([]);
      yield* Effect.flatMap(beginMcp(CODEX, true), mcp => mcp.bind('s1'));
      const { registry } = yield* mount({ session: gatedSession, settings: HANDOFF_ON }, { onRequestHandoff });
      fireEvent.click(screen.getByRole('button', { name: 'Handoff' }));
      assert.strictEqual(onRequestHandoff.mock.calls.length, 1);
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    { disabled: true, hasPlan: true },
    { disabled: true, hasPlan: false },
  ])(
    'without the hub, Handoff is disabled: $disabled when the chat has a plan file: $hasPlan',
    ({ disabled, hasPlan }) =>
      Effect.gen(function* () {
        const session = {
          ...gatedSession,
          transcript: {
            ...gatedSession.transcript,
            items: [
              ...gatedSession.transcript.items,
              {
                id: 'p1',
                kind: 'tool_call',
                status: 'completed',
                title: 'plan',
                toolCallId: 'p1',
                ...(hasPlan ? { planFilePath: '/proj/.claude/plans/p.md' } : {}),
              },
            ],
          },
        } as never;
        const { registry } = yield* mount({ session, settings: HANDOFF_ON });
        assert.strictEqual(screen.getByRole('button', { name: 'Handoff' }).hasAttribute('aria-disabled'), disabled);
        registry.dispose();
      }),
  );

  it.effect('Fork asks the agent to fork the session when the agent supports it', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const { registry } = yield* mount({ capabilities: { sessionFork: true }, session: gatedSession });
      const fork = screen.getByRole('button', { name: 'Fork' });
      assert.isFalse(fork.hasAttribute('aria-disabled'));
      fireEvent.click(fork);
      assert.isNull(screen.queryByText('Fork session'));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.include(calls, 'fork:s1');
        }),
      );
      registry.dispose();
    }).pipe(Effect.scoped),
  );
});

describe('SessionDirectoriesButton on the strip', () => {
  const withHistory = (directories: readonly string[], session: Record<string, unknown> = {}) =>
    mount({
      capabilities: { sessionAdditionalDirectories: true, sessionFork: true, sessionLoad: true },
      session: { ...gatedSession, ...session },
    }).pipe(
      Effect.tap(({ registry }) =>
        Effect.promise(() =>
          act(() => {
            updateHarnessSnapshot(registry, CODEX, current => ({
              ...current,
              sessionHistory: [{ additionalDirectories: [...directories], cwd: '/proj', sessionId: 's1' }],
            }));
            return Promise.resolve();
          }),
        ),
      ),
    );

  it.effect('stays after the first prompt, shows the count, and opens the editor when idle', () =>
    Effect.gen(function* () {
      const { registry } = yield* withHistory(['/x/a']);
      const button = screen.getByRole('button', { name: '+1 directories' });
      assert.isFalse(button.hasAttribute('aria-disabled'));
      fireEvent.click(button);
      assert.isNotNull(screen.getByText('Session directories'));
      registry.dispose();
    }),
  );

  it.effect('is disabled while a prompt is running', () =>
    Effect.gen(function* () {
      const { registry } = yield* withHistory(['/x/a'], { pendingClientRequest: 'prompt' });
      const button = screen.getByRole('button', { name: '+1 directories' });
      assert.strictEqual(button.getAttribute('aria-disabled'), 'true');
      assert.isFalse(button.hasAttribute('disabled'));
      fireEvent.click(button);
      assert.isNull(screen.queryByText('Session directories'));
      registry.dispose();
    }),
  );

  it.effect('Fork opens a dialog with the directories row and Cancel forks nothing', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const { registry } = yield* withHistory(['/x/a']);
      fireEvent.click(screen.getByRole('button', { name: 'Fork' }));
      assert.isNotNull(screen.getByText('Fork session'));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      assert.deepStrictEqual(calls, []);
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('Escape closes the Fork dialog without forking and focus returns to Fork', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const { registry } = yield* withHistory(['/x/a']);
      const fork = screen.getByRole('button', { name: 'Fork' });
      fork.focus();
      fireEvent.click(fork);
      fireEvent.keyDown(yield* Effect.promise(() => screen.findByRole('dialog')), { key: 'Escape' });
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isNull(screen.queryByRole('dialog'));
        }),
      );
      assert.deepStrictEqual(calls, []);
      assert.strictEqual(document.activeElement, fork);
      registry.dispose();
    }).pipe(Effect.scoped),
  );
});
