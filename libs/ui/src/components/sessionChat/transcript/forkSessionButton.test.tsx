// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach } from 'vitest';

import { installFakeAgent } from '../../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { emptySessionTranscript } from '../../../host/sessionUpdateReducer.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { renderInSessionChatSurface } from '../sessionChatSurface.testing.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('../useSessionChatSurface.tsx');
const { ForkFromHereButton } = await import('./ForkFromHereButton.tsx');

afterEach(cleanup);

const session = {
  cwd: '/proj',
  transcript: {
    ...emptySessionTranscript(),
    items: [
      { id: 'u1', kind: 'user_message' as const, text: 'hello' },
      { id: 'a1', kind: 'agent_message' as const, text: 'one' },
      { id: 'a2', kind: 'agent_message' as const, text: 'two' },
    ],
  },
};

const mount = (options: Parameters<typeof renderInSessionChatSurface>[1]) =>
  renderInSessionChatSurface(
    <SessionChatSurfaceProvider onClientError={() => undefined}>
      <ForkFromHereButton itemId="a1" />
      <ForkFromHereButton itemId="a2" />
    </SessionChatSurfaceProvider>,
    options,
  );

describe('whole-session Fork in the message footer', () => {
  it.effect('shows only on the last agent message', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ capabilities: { sessionFork: true }, session });
      assert.strictEqual(screen.getAllByRole('button', { name: 'Fork' }).length, 1);
      registry.dispose();
    }),
  );

  it.effect('is hidden when the agent cannot fork', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ session });
      assert.isNull(screen.queryByRole('button', { name: 'Fork' }));
      registry.dispose();
    }),
  );

  it.effect('is disabled with the reason while a turn runs, and inert on click', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const { registry } = yield* mount({
        capabilities: { sessionFork: true },
        session: { ...session, pendingClientRequest: 'prompt' },
      });
      const fork = screen.getByRole('button', { name: 'Fork' });
      assert.strictEqual(fork.getAttribute('aria-disabled'), 'true');
      assert.include(
        document.getElementById(fork.getAttribute('aria-describedby') ?? '')?.textContent,
        'Unavailable while a turn or handoff is running',
      );
      fireEvent.click(fork);
      assert.deepStrictEqual(calls, []);
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('forks the session on click', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const { registry } = yield* mount({ capabilities: { sessionFork: true }, session });
      fireEvent.click(screen.getByRole('button', { name: 'Fork' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.include(calls, 'fork:s1');
        }),
      );
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('opens the directories dialog when the agent takes directories; Cancel forks nothing', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const { registry } = yield* mount({
        capabilities: { sessionAdditionalDirectories: true, sessionFork: true, sessionLoad: true },
        session,
      });
      fireEvent.click(screen.getByRole('button', { name: 'Fork' }));
      assert.isNotNull(screen.getByText('Fork session'));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      assert.deepStrictEqual(calls, []);
      registry.dispose();
    }).pipe(Effect.scoped),
  );
});
