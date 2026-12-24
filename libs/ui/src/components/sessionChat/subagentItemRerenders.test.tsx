// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { harness, subagent } from '@lib/orchestration/harness/harnessSnapshot.testing';
import { applyLiveSessionUpdate } from '@lib/orchestration/harness/harnessStateTransitions';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach, vi } from 'vitest';

import { CODEX } from '../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';
import { renderInSessionChatSurface } from './sessionChatSurface.testing.tsx';

// Counts renders of the Subagent item as the transcript hands it to the work region. The wrapper is memoized, so a
// count moves only when the item prop changes identity (the real SubagentItemView's memo is left in place).
const itemRenders = { count: 0 };
vi.mock('./transcript/chatItems/SubagentItemView.tsx', async importOriginal => {
  const actual = await importOriginal<typeof import('./transcript/chatItems/SubagentItemView.tsx')>();
  const { memo } = await import('react');
  type Props = Parameters<typeof actual.SubagentItemView>[0];
  const Counted = memo<Props>(({ item }) => {
    itemRenders.count += 1;
    return <actual.SubagentItemView item={item} />;
  });
  return { SubagentItemView: Counted };
});

vi.mock('./transcript/workRegion/workRegionPhrase.ts', () => ({
  workRegionPhrase: (id: string) => `phrase-${id}`,
}));

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('./SessionChatSurfaceProvider.tsx');
const { ChatTranscript } = await import('./transcript/ChatTranscript.tsx');

afterEach(() => {
  cleanup();
  itemRenders.count = 0;
});

const CHUNKS = 50;
const ACTIVITIES = 20;

const activity = (i: number) => ({
  sessionUpdate: 'tool_call' as const,
  status: 'pending' as const,
  title: `grep ${String(i)}`,
  toolCallId: `t${String(i)}`,
});

it.effect('own-session and child-activity updates do not re-render a Subagent item in the work region', () =>
  Effect.gen(function* () {
    const { registry } = yield* renderInSessionChatSurface(
      <SessionChatSurfaceProvider onClientError={() => undefined}>
        <ChatTranscript />
      </SessionChatSurfaceProvider>,
      {
        session: {
          transcript: {
            items: [
              { id: 'u1', kind: 'user_message', text: 'go' },
              { id: 'subagent:c1', kind: 'subagent', subagentSessionId: 'c1' },
            ],
            cursors: new Map(),
            messageIndices: new Map(),
            toolCallIndices: new Map(),
          },
        },
      },
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        registry.dispose();
      }),
    );
    updateHarnessSnapshot(registry, CODEX, current => ({
      ...current,
      subagents: harness(
        [],
        [subagent('c1', 's1', { capabilities: { cancel: {} }, name: 'Worker', state: { state: 'running' } })],
      ).subagents,
    }));

    // The work region is collapsed until opened; open it so the Subagent item is mounted.
    fireEvent.click(screen.getByText('phrase-subagent:c1'));
    assert.isAtLeast(itemRenders.count, 1);
    itemRenders.count = 0;

    for (let i = 0; i < CHUNKS; i += 1) {
      act(() => {
        updateHarnessSnapshot(
          registry,
          CODEX,
          current =>
            applyLiveSessionUpdate(current, 's1', {
              content: { text: ` x${String(i)}`, type: 'text' },
              sessionUpdate: 'agent_message_chunk',
            }).snapshot,
        );
      });
    }
    assert.strictEqual(itemRenders.count, 0);

    for (let i = 0; i < ACTIVITIES; i += 1) {
      act(() => {
        updateHarnessSnapshot(registry, CODEX, current => applyLiveSessionUpdate(current, 'c1', activity(i)).snapshot);
      });
    }
    // Stale-UI guard: the row still shows the child's latest activity.
    assert.isNotNull(screen.queryByText(`grep ${String(ACTIVITIES - 1)}`));
    assert.strictEqual(itemRenders.count, 0);
  }).pipe(Effect.scoped),
);
