// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { CODEX } from '../../../../atoms/fakeAgent.testing.ts';
import { updateHarnessSnapshot } from '../../../../atoms/harnessSnapshot.ts';
import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { harness, session, subagent } from '../../../../host/harnessSnapshot.testing.ts';
import { applyLiveSessionUpdate } from '../../../../host/harnessStateTransitions.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';
import { theme } from '../../../../theme/themes.ts';

const { indicatorRenders } = vi.hoisted(() => ({ indicatorRenders: { count: 0 } }));

vi.mock('../../useCancelSubagent.ts', () => ({
  useCancelSubagent: () => ({ cancel: vi.fn(), cancelRequested: false }),
}));

// Counts real renders of the indicator (the memo wrapper is kept by rendering the real one inside a counter).
vi.mock('./SubagentStatusIndicator.tsx', async importOriginal => {
  const actual = await importOriginal<typeof import('./SubagentStatusIndicator.tsx')>();
  const { memo } = await import('react');
  const Counted: typeof actual.SubagentStatusIndicator = memo(props => {
    indicatorRenders.count += 1;
    return <actual.SubagentStatusIndicator {...props} />;
  });
  return { SubagentStatusIndicator: Counted };
});

bindHostRuntime(createHostRuntime(mockHostLayer));
const { selectedAtom } = await import('../../../../atoms/backendState.atoms.ts');
const { SubagentItemView } = await import('./SubagentItemView.tsx');
const { SessionChatSurfaceProvider } = await import('../../useSessionChatSurface.tsx');

afterEach(() => {
  cleanup();
  indicatorRenders.count = 0;
});

const mount = () => {
  const registry = AtomRegistry.make();
  updateHarnessSnapshot(registry, CODEX, () =>
    harness([session('s1')], [subagent('c1', 's1', { name: 'Worker', state: { state: 'running' } })]),
  );
  registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <SessionChatSurfaceProvider onClientError={() => undefined}>
          <SubagentItemView item={{ id: 'subagent:c1', kind: 'subagent', subagentSessionId: 'c1' }} />
        </SessionChatSurfaceProvider>
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  return registry;
};

const activity = (i: number) => ({
  sessionUpdate: 'tool_call' as const,
  status: 'pending' as const,
  title: `grep ${i}`,
  toolCallId: `t${i}`,
});

it('an activity change re-renders only the activity line, never the status indicator', () => {
  const registry = mount();
  const spinner = screen.getByRole('progressbar');
  const before = indicatorRenders.count;
  for (let i = 0; i < 20; i += 1) {
    act(() => {
      updateHarnessSnapshot(registry, CODEX, current => applyLiveSessionUpdate(current, 'c1', activity(i)).snapshot);
    });
  }
  assert.isNotNull(screen.queryByText('grep 19'));
  assert.strictEqual(screen.getByRole('progressbar'), spinner);
  assert.strictEqual(indicatorRenders.count, before);
});

it('a state change still updates the status indicator', () => {
  const registry = mount();
  assert.isNotNull(screen.queryByRole('progressbar'));
  act(() => {
    updateHarnessSnapshot(registry, CODEX, current => ({
      ...current,
      subagents: harness([], [subagent('c1', 's1', { name: 'Worker', state: { state: 'completed' } })]).subagents,
    }));
  });
  assert.isNull(screen.queryByRole('progressbar'));
  assert.isNotNull(screen.getByLabelText('Finished'));
});
