// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { CLAUDE, CODEX } from '../../atoms/fakeAgent.testing.ts';
import { updateHarnessSnapshot } from '../../atoms/harnessSnapshot.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import type { AgentLaunchTarget } from '../../host/agentLaunchTarget.ts';
import { harness, session, subagent } from '../../host/harnessSnapshot.testing.ts';
import type { SubagentSnapshot } from '../../host/subagent.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';
import { theme } from '../../theme/themes.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { selectedAtom, subagentViewAtom, viewedSubagentAtom } = await import('../../atoms/backendState.atoms.ts');
const { SubagentView } = await import('./SubagentView.tsx');
const { SubagentItemView } = await import('./transcript/chatItems/SubagentItemView.tsx');
const { SessionChatSurfaceProvider } = await import('./useSessionChatSurface.tsx');

afterEach(cleanup);

/** Opens the Subagent view the way a user does: by clicking the Subagent row in the parent's transcript. */
const openFromRow = (childLaunchTarget: AgentLaunchTarget) => {
  const registry = AtomRegistry.make();
  const child: SubagentSnapshot = {
    ...subagent('c1', 's1', { name: 'Spawned child' }),
    kind: 'spawned',
    launchTarget: childLaunchTarget,
  };
  // The Selected session `s1` is on CODEX, so its Spawned subagent mirror lives in CODEX's snapshot (ADR 0011).
  updateHarnessSnapshot(registry, CODEX, () => harness([session('s1')], [child]));
  registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <SessionChatSurfaceProvider onClientError={() => undefined}>
          <SubagentItemView item={{ id: 'subagent:c1', kind: 'subagent', subagentSessionId: 'c1' }} />
          <SubagentView onClientError={() => undefined} />
        </SessionChatSurfaceProvider>
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  fireEvent.click(screen.getByRole('button'));
  return registry;
};

const assertViewRendered = (registry: ReturnType<typeof AtomRegistry.make>) => {
  // The Selected session's target (where the mirror lives), not the child's.
  assert.strictEqual(registry.get(viewedSubagentAtom)?.selectedLaunchTarget, CODEX);
  assert.isDefined(registry.get(subagentViewAtom));
  assert.isDefined(screen.getByLabelText('Subagent path'));
  // Row and view both show the child's name.
  assert.isAtLeast(screen.getAllByText('Spawned child').length, 2);
};

describe('Subagent view opened from a row (#621)', () => {
  it('renders the view for a Spawned subagent on a different Provider than its parent', () => {
    assertViewRendered(openFromRow(CLAUDE));
  });

  it('renders the view for a Spawned subagent on the same Provider as its parent', () => {
    assertViewRendered(openFromRow(CODEX));
  });
});
