// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach } from 'vitest';

import { CODEX } from '../../../atoms/fakeAgent.testing.ts';
import { updateHarnessSnapshot } from '../../../atoms/harnessSnapshot.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { handoffDocumentKey } from '../../../host/handoffLineage.ts';
import type { HandoffRef } from '../../../host/historyEntry.ts';
import type { ChatItem } from '../../../host/sessionUpdateReducer.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { renderInSessionChatSurface } from '../sessionChatSurface.testing.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('../useSessionChatSurface.tsx');
const { ChatTranscript } = await import('./ChatTranscript.tsx');

afterEach(cleanup);

const ref = (sessionId: string, document: string): HandoffRef => ({
  documentKey: handoffDocumentKey(document),
  launchTarget: CODEX,
  mode: 'continue',
  sessionId,
});
const handoffTurn = (n: string): ChatItem[] => [
  { id: `u${n}`, kind: 'user_message', text: `hand off ${n}` },
  {
    handoffAccepted: true,
    handoffDocument: `doc ${n}`,
    id: `t${n}`,
    kind: 'tool_call',
    status: 'completed',
    title: 'mcp__hoa_hub__submit_handoff',
    toolCallId: `h${n}`,
  },
];

const renderSource = (items: readonly ChatItem[]) =>
  Effect.gen(function* () {
    const { registry } = yield* renderInSessionChatSurface(
      <SessionChatSurfaceProvider onClientError={() => undefined}>
        <ChatTranscript />
      </SessionChatSurfaceProvider>,
      { session: { transcript: { items, messageIndices: new Map(), toolCallIndices: new Map() } } },
    );
    act(() => {
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [
          { cwd: '/p', handoffTo: [ref('b', 'doc 1'), ref('c', 'doc 2')], sessionId: 's1', title: 'Source' },
          { cwd: '/p', handoffFrom: ref('s1', 'doc'), sessionId: 'b', title: 'Beta' },
          { cwd: '/p', handoffFrom: ref('s1', 'doc'), sessionId: 'c', title: 'Gamma' },
        ],
      }));
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        registry.dispose();
      }),
    );
  });

it.effect('each "Handed off" marker links its own target, and "Continued in" follows the last one once', () =>
  Effect.gen(function* () {
    yield* renderSource([...handoffTurn('1'), ...handoffTurn('2')]);
    assert.lengthOf(screen.getAllByRole('button', { name: 'Handed off' }), 2);
    // Each target: once in its own marker, once in the block.
    assert.lengthOf(screen.getAllByRole('button', { name: 'Gamma' }), 2);
    assert.lengthOf(screen.getAllByRole('button', { name: 'Beta' }), 2);
    assert.lengthOf(screen.getAllByText('Continued in'), 1);
  }).pipe(Effect.scoped),
);

it.effect('"Continued in" still shows at the end of a transcript without a Handed off marker', () =>
  Effect.gen(function* () {
    yield* renderSource([{ id: 'u1', kind: 'user_message', text: 'hello' }]);
    assert.isNull(screen.queryByRole('button', { name: 'Handed off' }));
    assert.lengthOf(screen.getAllByText('Continued in'), 1);
    assert.isNotNull(screen.getByRole('button', { name: 'Beta' }));
  }).pipe(Effect.scoped),
);
