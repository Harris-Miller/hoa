// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { applyLiveSessionUpdate } from '@lib/orchestration/harness/harnessStateTransitions';
import { emptySessionTranscript } from '@lib/orchestration/harness/sessionUpdateReducer';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { Effect, Layer } from 'effect';
import { Profiler } from 'react';
import { afterEach } from 'vitest';

import { makeRecordingAnalytics, summarize } from '../../../analytics/recordingAnalytics.testing.ts';
import type { FakeAgentOpts } from '../../../atoms/fakeAgent.testing.ts';
import { CLAUDE, CODEX, installFakeAgent } from '../../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { renderInSessionChatSurface } from '../sessionChatSurface.testing.tsx';

const recording = makeRecordingAnalytics();
bindHostRuntime(createHostRuntime(Layer.merge(mockHostLayer, recording.layer)));
const { SessionChatSurfaceProvider } = await import('../SessionChatSurfaceProvider.tsx');
const { ForkFromHereButton, ForkSessionDialogHost } = await import('./ForkFromHereButton.tsx');

afterEach(() => {
  cleanup();
  recording.events.length = 0;
});

type FakeMeta = {
  readonly jetbrains: {
    readonly air: { readonly fork: { readonly messageId: string; readonly messageOccurrence: number } };
  };
};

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
      <ForkSessionDialogHost />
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
      const { registry } = yield* mount({ capabilities: { sessionFork: true, sessionLoad: true }, session });
      fireEvent.click(screen.getByRole('button', { name: 'Fork' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.include(calls, 'fork:s1');
        }),
      );
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.deepStrictEqual(summarize(recording.events), [
            { name: 'session_forked', properties: { launch_target: CODEX } },
          ]);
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

  it.effect('Escape closes the Fork dialog without forking and focus returns to Fork', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const { registry } = yield* mount({
        capabilities: { sessionAdditionalDirectories: true, sessionFork: true, sessionLoad: true },
        session,
      });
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

  it.effect('keeps the dialog open when a new agent message moves the button', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const { registry } = yield* mount({
        capabilities: { sessionAdditionalDirectories: true, sessionFork: true, sessionLoad: true },
        session,
      });
      fireEvent.click(screen.getByRole('button', { name: 'Fork' }));
      yield* Effect.promise(() => screen.findByRole('dialog'));
      act(() => {
        updateHarnessSnapshot(
          registry,
          CODEX,
          current =>
            applyLiveSessionUpdate(current, 's1', {
              content: { text: 'x', type: 'text' },
              messageId: 'a3',
              sessionUpdate: 'agent_message_chunk',
            }).snapshot,
        );
      });
      assert.isNotNull(screen.queryByRole('dialog'));
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('does not re-render on a tool call after the last agent message', () =>
    Effect.gen(function* () {
      let commits = 0;
      const { registry } = yield* renderInSessionChatSurface(
        <SessionChatSurfaceProvider onClientError={() => undefined}>
          <Profiler
            id="fork"
            onRender={() => {
              commits += 1;
            }}
          >
            <ForkFromHereButton itemId="a2" />
          </Profiler>
        </SessionChatSurfaceProvider>,
        { capabilities: { sessionFork: true }, session },
      );
      assert.isNotNull(screen.getByRole('button', { name: 'Fork' }));
      commits = 0;
      for (let i = 0; i < 5; i += 1) {
        act(() => {
          updateHarnessSnapshot(
            registry,
            CODEX,
            current =>
              applyLiveSessionUpdate(current, 's1', {
                sessionUpdate: 'tool_call',
                title: `t${String(i)}`,
                toolCallId: `t${String(i)}`,
              }).snapshot,
          );
        });
      }
      assert.strictEqual(commits, 0);
      // Positive control: a new agent message moves the button, so this one commits.
      act(() => {
        updateHarnessSnapshot(
          registry,
          CODEX,
          current =>
            applyLiveSessionUpdate(current, 's1', {
              content: { text: 'x', type: 'text' },
              messageId: 'a3',
              sessionUpdate: 'agent_message_chunk',
            }).snapshot,
        );
      });
      assert.isAtLeast(commits, 1);
      registry.dispose();
    }).pipe(Effect.scoped),
  );
});

const wireSession = {
  cwd: '/proj',
  transcript: {
    ...emptySessionTranscript(),
    items: [
      { id: 'u1', kind: 'user_message' as const, text: 'hello' },
      { fromWire: true as const, id: 'a1', kind: 'agent_message' as const, text: 'one' },
      { fromWire: true as const, id: 'a2', kind: 'agent_message' as const, text: 'two' },
    ],
    messageIndices: new Map([
      ['u1', 0],
      ['a1', 1],
      ['a2', 2],
    ]),
  },
};

describe('Fork from here in the message footer', () => {
  const mountClaude = (options: Pick<NonNullable<Parameters<typeof mount>[0]>, 'capabilities' | 'session'>) =>
    renderInSessionChatSurface(
      <SessionChatSurfaceProvider onClientError={() => undefined}>
        <ForkFromHereButton itemId="a1" />
        <ForkSessionDialogHost />
      </SessionChatSurfaceProvider>,
      {
        capabilities: { sessionFork: true, sessionLoad: true, ...options.capabilities },
        launchTarget: CLAUDE,
        session: wireSession,
        ...(options.session === undefined ? {} : { session: options.session }),
      },
    );

  it.effect('forks at the message', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const received: NonNullable<FakeAgentOpts['mcp']>['received'] = [];
      yield* installFakeAgent(calls, { mcp: { received } }, CLAUDE);
      const { registry } = yield* mountClaude({});
      fireEvent.click(screen.getByRole('button', { name: 'Fork from here' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.include(calls, 'fork:s1');
        }),
      );
      const fork = (received[0]?.meta as FakeMeta | undefined)?.jetbrains.air.fork;
      assert.strictEqual(fork?.messageId, 'a1');
      assert.strictEqual(fork?.messageOccurrence, 1);
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('opens the directories dialog and forks at the message on confirm; Cancel forks nothing', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const received: NonNullable<FakeAgentOpts['mcp']>['received'] = [];
      yield* installFakeAgent(calls, { mcp: { received } }, CLAUDE);
      const { registry } = yield* mountClaude({ capabilities: { sessionAdditionalDirectories: true } });
      fireEvent.click(screen.getByRole('button', { name: 'Fork from here' }));
      yield* Effect.promise(() => screen.findByRole('dialog'));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      assert.deepStrictEqual(calls, []);
      fireEvent.click(screen.getByRole('button', { name: 'Fork from here' }));
      yield* Effect.promise(() => screen.findByRole('dialog'));
      fireEvent.click(screen.getByRole('button', { name: 'Fork' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.include(calls, 'fork:s1');
        }),
      );
      assert.strictEqual((received[0]?.meta as FakeMeta | undefined)?.jetbrains.air.fork.messageId, 'a1');
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('is disabled with the reason while a turn runs, and inert on click', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls, {}, CLAUDE);
      const { registry } = yield* mountClaude({ session: { ...wireSession, pendingClientRequest: 'prompt' } });
      const fork = screen.getByRole('button', { name: 'Fork from here' });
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

  it.effect('is disabled when the session has no working directory', () =>
    Effect.gen(function* () {
      const { registry } = yield* mountClaude({ session: { ...wireSession, cwd: undefined } });
      assert.strictEqual(screen.getByRole('button', { name: 'Fork from here' }).getAttribute('aria-disabled'), 'true');
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('is hidden for a user message', () =>
    Effect.gen(function* () {
      const { registry } = yield* renderInSessionChatSurface(
        <SessionChatSurfaceProvider onClientError={() => undefined}>
          <ForkFromHereButton itemId="u1" />
        </SessionChatSurfaceProvider>,
        { capabilities: { sessionFork: true }, launchTarget: CLAUDE, session: wireSession },
      );
      assert.isNull(screen.queryByRole('button', { name: /Fork/ }));
      registry.dispose();
    }),
  );
});
