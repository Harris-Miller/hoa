// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import type { PendingElicitation } from '@lib/orchestration/harness/pendingInteractions';
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach } from 'vitest';

import { CODEX } from '../../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { hubControlAtom, hubSessionModeAtom } from '../../../host/hubControl.ts';
import type { CommandInput } from '../../../host/hubControl.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { renderInSessionChatSurface } from '../sessionChatSurface.testing.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('../SessionChatSurfaceProvider.tsx');
const { PendingElicitationDock } = await import('./PendingElicitationDock.tsx');

const { ChatTranscript } = await import('../transcript/ChatTranscript.tsx');

afterEach(cleanup);

describe('PendingElicitationDock', () => {
  it.effect('renders nothing without a Pending elicitation', () =>
    Effect.gen(function* () {
      const { registry, view } = yield* renderInSessionChatSurface(
        <SessionChatSurfaceProvider onClientError={() => undefined}>
          <PendingElicitationDock />
        </SessionChatSurfaceProvider>,
      );
      assert.strictEqual(view.container.innerHTML, '');
      registry.dispose();
    }),
  );

  it.effect('shows the oldest Pending elicitation and how many more wait behind it', () =>
    Effect.gen(function* () {
      const elicitation = (id: string, message: string): PendingElicitation => ({
        id,
        request: { message, mode: 'form', requestedSchema: { properties: {}, type: 'object' }, sessionId: 's1' },
        resolve: () => undefined,
        sessionId: 's1',
      });
      const { registry, view } = yield* renderInSessionChatSurface(
        <SessionChatSurfaceProvider onClientError={() => undefined}>
          <PendingElicitationDock />
        </SessionChatSurfaceProvider>,
        {
          session: {
            pendingElicitation: elicitation('e1', 'First question'),
            waitingElicitations: [elicitation('e2', 'Second question'), elicitation('e3', 'Third question')],
          },
        },
      );
      assert.isNotNull(view.queryByText('First question'));
      assert.isNull(view.queryByText('Second question'));
      assert.isNotNull(view.queryByText('2 more waiting'));
      registry.dispose();
    }),
  );
});

it.live('root interaction callbacks send the IDs from the rendered cards', () =>
  Effect.gen(function* () {
    const permission = {
      id: 'shown-permission',
      request: {
        options: [{ kind: 'allow_once' as const, name: 'Allow once', optionId: 'allow' }],
        sessionId: 's1',
        toolCall: { toolCallId: 'approve' },
      },
      resolve: () => undefined,
      sessionId: 's1',
    };
    const elicitation: PendingElicitation = {
      id: 'shown-elicitation',
      request: {
        message: 'Confirm',
        mode: 'form',
        requestedSchema: { properties: {}, type: 'object' },
        sessionId: 's1',
      },
      resolve: () => undefined,
      sessionId: 's1',
    };
    const { registry, view } = yield* renderInSessionChatSurface(
      <SessionChatSurfaceProvider onClientError={() => undefined}>
        <ChatTranscript />
        <PendingElicitationDock />
      </SessionChatSurfaceProvider>,
      { session: { pendingElicitation: elicitation, pendingPermission: permission } },
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        registry.dispose();
      }),
    );
    const commands: CommandInput[] = [];
    act(() => {
      registry.set(hubSessionModeAtom, true);
      registry.set(hubControlAtom, {
        command: command =>
          Effect.sync(() => {
            commands.push(command);
            return undefined;
          }),
        instance: Symbol('Hub'),
        patchSettings: () => Effect.succeed(undefined),
        select: () => Effect.void,
        subscribe: () => Effect.void,
        unsubscribe: () => Effect.void,
      });
    });
    const allow = view.getByRole('button', { name: 'Allow once' });
    const cancel = view.getByRole('button', { name: 'Cancel' });
    act(() => {
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: {
          s1: {
            ...current.sessions.s1,
            pendingElicitation: { ...elicitation, id: 'next-elicitation' },
            pendingPermission: { ...permission, id: 'next-permission' },
          },
        },
      }));
      fireEvent.click(allow);
      fireEvent.click(cancel);
    });
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.sameDeepMembers(commands, [
          {
            op: 'answerPermission',
            input: { interactionId: 'shown-permission', launchTarget: CODEX, optionId: 'allow', sessionId: 's1' },
          },
          {
            op: 'answerElicitation',
            input: {
              interactionId: 'shown-elicitation',
              launchTarget: CODEX,
              response: { action: 'cancel' },
              sessionId: 's1',
            },
          },
        ]);
      }),
    );
  }).pipe(Effect.scoped),
);
