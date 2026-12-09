// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import type { FC, ReactNode } from 'react';
import { useState } from 'react';
import { afterEach, vi } from 'vitest';

import { CODEX } from '../../../../atoms/fakeAgent.testing.ts';
import { updateHarnessSnapshot } from '../../../../atoms/harnessSnapshot.ts';
import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { harness, session, subagent } from '../../../../host/harnessSnapshot.testing.ts';
import { applyLiveSessionUpdate } from '../../../../host/harnessStateTransitions.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';
import { theme } from '../../../../theme/themes.ts';

const { cancelState, indicatorRenders, rowRenders } = vi.hoisted(() => ({
  cancelState: {
    cancel: () => undefined,
    cancelRequested: false,
    listeners: new Set<() => void>(),
    set(value: boolean) {
      this.cancelRequested = value;
      for (const listener of this.listeners) listener();
    },
  },
  indicatorRenders: { count: 0 },
  rowRenders: { count: 0 },
}));

// Stable `cancel` like the real hook; `cancelRequested` behaves like state (a change re-renders the subscriber).
vi.mock('../../useCancelSubagent.ts', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useCancelSubagent: () => ({
      cancel: cancelState.cancel,
      cancelRequested: useSyncExternalStore(
        listener => {
          cancelState.listeners.add(listener);
          return () => cancelState.listeners.delete(listener);
        },
        () => cancelState.cancelRequested,
      ),
    }),
  };
});

// Counts real SubagentRow renders without wrapping it: the row renders this un-memoized icon on every render,
// so the count moves exactly when the production row re-renders (and its memo is left intact to be tested).
vi.mock('../../../AgentLaunchTargetIcon.tsx', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../AgentLaunchTargetIcon.tsx')>();
  const Counted: typeof actual.AgentLaunchTargetIcon = props => {
    rowRenders.count += 1;
    return <actual.AgentLaunchTargetIcon {...props} />;
  };
  return { AgentLaunchTargetIcon: Counted };
});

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
const { SubagentRow } = await import('./SubagentRow.tsx');
const { SessionChatSurfaceProvider } = await import('../../useSessionChatSurface.tsx');

afterEach(() => {
  cleanup();
  indicatorRenders.count = 0;
  rowRenders.count = 0;
  cancelState.cancelRequested = false;
  cancelState.listeners.clear();
});

const onClientError = () => undefined;

const ITEM = { id: 'subagent:c1', kind: 'subagent', subagentSessionId: 'c1' } as const;

const mount = (
  renderChild: (tick: number) => ReactNode = () => <SubagentItemView item={{ ...ITEM }} />,
  child: Parameters<typeof subagent>[2] = { capabilities: { cancel: {} }, name: 'Worker', state: { state: 'running' } },
) => {
  const registry = AtomRegistry.make();
  updateHarnessSnapshot(registry, CODEX, () => harness([session('s1')], [subagent('c1', 's1', child)]));
  registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
  // A stateful parent: bumping it re-renders for real, handing the children fresh (equal) props each time.
  let bump = () => undefined;
  const Parent: FC<{ readonly children: (tick: number) => ReactNode }> = ({ children }) => {
    const [tick, setTick] = useState(0);
    bump = () => {
      setTick(t => t + 1);
    };
    return children(tick);
  };
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <SessionChatSurfaceProvider onClientError={onClientError}>
          <Parent>{renderChild}</Parent>
        </SessionChatSurfaceProvider>
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  return {
    registry,
    rerender: () => {
      act(bump);
    },
  };
};

const activity = (i: number) => ({
  sessionUpdate: 'tool_call' as const,
  status: 'pending' as const,
  title: `grep ${i}`,
  toolCallId: `t${i}`,
});

it('an activity change re-renders only the activity line, never the status indicator', () => {
  const { registry } = mount();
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
  const { registry } = mount();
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

it('a parent re-render with equal props does not re-render the row (via the item view)', () => {
  const { rerender } = mount();
  const before = rowRenders.count;
  assert.isAbove(before, 0);
  for (let i = 0; i < 5; i += 1) rerender();
  assert.strictEqual(rowRenders.count, before);
});

it('a parent re-render with equal props does not re-render a bare row', () => {
  const { rerender } = mount(() => <SubagentRow childId="c1" />);
  const before = rowRenders.count;
  assert.isAbove(before, 0);
  for (let i = 0; i < 5; i += 1) rerender();
  assert.strictEqual(rowRenders.count, before);
});

it('a cancel-state flip still updates the Cancel button', () => {
  mount();
  assert.isFalse(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled);
  act(() => {
    cancelState.set(true);
  });
  assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled);
});

it('a finished child drops the Cancel button', () => {
  const { registry } = mount();
  assert.isNotNull(screen.queryByRole('button', { name: 'Cancel' }));
  act(() => {
    updateHarnessSnapshot(registry, CODEX, current => ({
      ...current,
      subagents: harness(
        [],
        [subagent('c1', 's1', { capabilities: { cancel: {} }, name: 'Worker', state: { state: 'completed' } })],
      ).subagents,
    }));
  });
  assert.isNull(screen.queryByRole('button', { name: 'Cancel' }));
});

it('a row for an unnamed child renders the fallback name', () => {
  mount(undefined, { state: { state: 'running' } });
  assert.isNotNull(screen.queryByText('Subagent'));
});
