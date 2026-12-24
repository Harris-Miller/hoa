// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach, vi } from 'vitest';

import { CODEX, installFakeHub } from '../../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { beginMcp } from '../../../host/hubSessions.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { renderInSessionChatSurface } from '../sessionChatSurface.testing.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('../SessionChatSurfaceProvider.tsx');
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
      assert.isNull(screen.queryByRole('button', { name: 'Fork' }));
      registry.dispose();
    }),
  );

  it.effect('disables Handoff when its gate is false', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ settings: HANDOFF_ON });
      assert.strictEqual(screen.getByRole('button', { name: 'Handoff' }).getAttribute('aria-disabled'), 'true');
      registry.dispose();
    }),
  );

  it.effect('keeps unavailable Handoff focusable, described by their reason, and inert on click', () =>
    Effect.gen(function* () {
      const onRequestHandoff = vi.fn();
      const { registry } = yield* mount({ settings: HANDOFF_ON }, { onRequestHandoff });
      const handoff = screen.getByRole('button', { name: 'Handoff' });
      assert.strictEqual(
        document.getElementById(handoff.getAttribute('aria-describedby') ?? '')?.textContent,
        'The hub client has not started.',
      );
      fireEvent.click(handoff);
      assert.strictEqual(onRequestHandoff.mock.calls.length, 0);
      registry.dispose();
    }),
  );

  it.effect('names why Handoff is unavailable in their tooltips', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ settings: HANDOFF_ON });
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
});
