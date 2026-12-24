// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import type { HandoffRef } from '@lib/orchestration/harness/historyEntry';
import type { ChatItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import { act, cleanup, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach } from 'vitest';

import { CODEX } from '../../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { renderInSessionChatSurface } from '../sessionChatSurface.testing.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('../SessionChatSurfaceProvider.tsx');
const { ChatTranscript } = await import('./ChatTranscript.tsx');

afterEach(cleanup);

const ref = (sessionId: string, toolCallId?: string): HandoffRef => ({
  launchTarget: CODEX,
  mode: 'continue',
  sessionId,
  ...(toolCallId === undefined ? {} : { toolCallId }),
});
// Every turn submits the very same document: only the tool call tells the markers apart.
const handoffTurn = (n: string): ChatItem[] => [
  { id: `u${n}`, kind: 'user_message', text: `hand off ${n}` },
  {
    handoffAccepted: true,
    handoffDocument: 'same doc',
    id: `t${n}`,
    kind: 'tool_call',
    status: 'completed',
    title: 'mcp__hoa_hub__submit_handoff',
    toolCallId: `h${n}`,
  },
];

const buttonsOf = (marker: HTMLElement) =>
  [...(marker.closest('li')?.querySelectorAll('button') ?? [])].map(button => button.textContent);

const renderSource = (items: readonly ChatItem[], handoffTo = [ref('b', 'h1'), ref('c', 'h2')]) =>
  Effect.gen(function* () {
    const { registry } = yield* renderInSessionChatSurface(
      <SessionChatSurfaceProvider onClientError={() => undefined}>
        <ChatTranscript />
      </SessionChatSurfaceProvider>,
      { session: { transcript: { items, cursors: new Map(), messageIndices: new Map(), toolCallIndices: new Map() } } },
    );
    act(() => {
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [
          { cwd: '/p', handoffTo, sessionId: 's1', title: 'Source' },
          { cwd: '/p', handoffFrom: ref('s1'), sessionId: 'b', title: 'Beta' },
          { cwd: '/p', handoffFrom: ref('s1'), sessionId: 'c', title: 'Gamma' },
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
    const [first, second] = screen.getAllByRole('button', { name: 'Handed off' });
    assert.deepStrictEqual(buttonsOf(first), ['Handed off', 'Beta']);
    assert.deepStrictEqual(buttonsOf(second), ['Handed off', 'Gamma']);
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

it.effect("a marker whose delivery failed links nothing, and never takes an older marker's target", () =>
  Effect.gen(function* () {
    // Only the first Handoff completed; the second (identical document) failed, so only `h1` has a target.
    yield* renderSource([...handoffTurn('1'), ...handoffTurn('2')], [ref('b', 'h1')]);
    const markers = screen.getAllByRole('button', { name: 'Handed off' });
    assert.lengthOf(markers, 2);
    // Beta: once in the first marker, once in the block. Never in the second marker.
    assert.lengthOf(screen.getAllByRole('button', { name: 'Beta' }), 2);
    assert.deepStrictEqual(buttonsOf(markers[0]), ['Handed off', 'Beta']);
    assert.deepStrictEqual(buttonsOf(markers[1]), ['Handed off']);
  }).pipe(Effect.scoped),
);
