// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { CODEX } from '../../../../atoms/fakeAgent.testing.ts';
import { updateHarnessSnapshot } from '../../../../atoms/harnessSnapshot.ts';
import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { harness, session, subagent } from '../../../../host/harnessSnapshot.testing.ts';
import type { ChatItem } from '../../../../host/sessionUpdateReducer.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';
import { theme } from '../../../../theme/themes.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { selectedAtom } = await import('../../../../atoms/backendState.atoms.ts');
const { SessionChatSurfaceProvider } = await import('../../useSessionChatSurface.tsx');
const { WorkRegionView } = await import('./WorkRegionView.tsx');

afterEach(cleanup);

const items: ChatItem[] = [
  { id: 'subagent:c1', kind: 'subagent', subagentSessionId: 'c1' },
  { id: 'subagent:c2', kind: 'subagent', subagentSessionId: 'c2' },
  { id: 't1', kind: 'agent_thought', text: 'Pondering the plan' },
  { id: 'subagent:c3', kind: 'subagent', subagentSessionId: 'c3' },
];

const mount = (inFlight: boolean, regionItems: ChatItem[] = items) => {
  const registry = AtomRegistry.make();
  updateHarnessSnapshot(registry, CODEX, () =>
    harness(
      [session('s1')],
      [
        subagent('c1', 's1', { name: 'Runner', state: { state: 'running' } }),
        subagent('c2', 's1', { name: 'Finisher', state: { state: 'completed' } }),
        subagent('c3', 's1', { name: 'Last', state: { state: 'completed' } }),
      ],
    ),
  );
  registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
  return render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <SessionChatSurfaceProvider onClientError={() => undefined}>
          <WorkRegionView
            inFlight={inFlight}
            region={{
              id: 'w1',
              isLastInTurn: true,
              isLastTurn: true,
              items: regionItems,
              kind: 'work_region',
              userMessage: { id: 'u1', kind: 'user_message', text: 'go' },
            }}
          />
        </SessionChatSurfaceProvider>
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
};

describe('WorkRegionView pinned subagents', () => {
  it('pins running and completed subagents above the preview, which shows the latest non-subagent item', () => {
    mount(true);
    const names = ['Runner', 'Finisher', 'Last'].map(name => screen.getByText(name));
    const preview = screen.getByText('Pondering the plan');
    for (const node of names) {
      assert.strictEqual(node.compareDocumentPosition(preview), Node.DOCUMENT_POSITION_FOLLOWING);
    }
    assert.strictEqual(screen.getAllByText('Runner').length, 1);
  });

  it('keeps them pinned when no turn is in flight', () => {
    mount(false);
    assert.isNotNull(screen.getByText('Runner'));
    assert.isNull(screen.queryByText('Pondering the plan'));
  });

  it('shows only the pinned subagents, no preview item, for a collapsed in-flight region of only subagents', () => {
    const { container } = mount(
      true,
      items.filter(item => item.kind === 'subagent'),
    );
    assert.isNotNull(screen.getByText('Runner'));
    assert.isNotNull(screen.getByText('Last'));
    assert.strictEqual(container.querySelectorAll('ul').length, 1);
  });

  it('renders each subagent once when expanded', () => {
    mount(true);
    fireEvent.click(screen.getByRole('button', { name: /^Work(ing|ed)/ }));
    assert.strictEqual(screen.getAllByText('Runner').length, 1);
    assert.strictEqual(screen.getAllByText('Finisher').length, 1);
  });
});

describe('WorkRegionView limit failures', () => {
  const limitFailure: ChatItem = {
    actions: [],
    category: 'limit',
    id: 'f1',
    kind: 'session_failure',
    revision: 1,
    severity: 'error',
    title: "You've hit your usage limit.",
  };
  const otherFailure: ChatItem = { ...limitFailure, category: 'connection', id: 'f2', title: 'Connection dropped' };
  const th: ChatItem = { id: 't1', kind: 'agent_thought', text: 'Pondering the plan' };

  it('shows a limit failure while the region is collapsed', () => {
    mount(false, [th, limitFailure]);
    assert.isNotNull(screen.getByText("You've hit your usage limit."));
  });

  it('keeps a non-limit failure hidden while collapsed', () => {
    mount(false, [th, otherFailure]);
    assert.isNull(screen.queryByText('Connection dropped'));
  });

  it('renders the limit failure once when in flight and it is the latest item', () => {
    mount(true, [th, limitFailure]);
    assert.strictEqual(screen.getAllByText("You've hit your usage limit.").length, 1);
    assert.isNotNull(screen.getByText('Pondering the plan'));
  });

  it('renders the limit failure once when expanded', () => {
    mount(false, [th, limitFailure]);
    fireEvent.click(screen.getByRole('button', { name: /^Work(ing|ed)/ }));
    assert.strictEqual(screen.getAllByText("You've hit your usage limit.").length, 1);
  });

  it('renders a limit failure between two segments once, outside any segment', () => {
    const tool = (id: string): ChatItem => ({ id, kind: 'tool_call', status: 'completed', title: id, toolCallId: id });
    mount(false, [tool('tool-a1'), tool('tool-a2'), limitFailure, tool('tool-b1'), tool('tool-b2')]);
    fireEvent.click(screen.getByRole('button', { name: /^Work(ing|ed)/ }));
    // Segments are collapsed (their tool calls unmounted), yet the failure shows: it sits outside any segment.
    assert.isNull(screen.queryByText('tool-a1'));
    assert.isNull(screen.queryByText('tool-b1'));
    assert.strictEqual(screen.getAllByText("You've hit your usage limit.").length, 1);
  });
});

describe('WorkRegionView segments', () => {
  const tool = (id: string): ChatItem => ({ id, kind: 'tool_call', status: 'completed', title: id, toolCallId: id });
  const message: ChatItem = { id: 'm', kind: 'agent_message', text: 'interim' };
  const thought: ChatItem = { id: 'th', kind: 'agent_thought', text: 'Pondering the plan' };

  it('shows a segment of one item flat and folds a longer one under its summary', () => {
    mount(false, [tool('tool-a'), message, thought, tool('tool-b')]);
    fireEvent.click(screen.getByRole('button', { name: /^Work(ing|ed)/ }));
    assert.isNotNull(screen.getByText('tool-a'));
    assert.isNotNull(screen.getByText('1 tool call, 1 thought'));
    assert.isNull(screen.queryByText('tool-b'));
    assert.isNull(screen.queryByText('1 tool call'));
  });
});
