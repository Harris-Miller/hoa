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
import { harness, session, subagent } from '../../host/harnessSnapshot.testing.ts';
import type { SubagentSnapshot } from '../../host/subagent.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';
import { theme } from '../../theme/themes.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { selectedAtom, subagentViewAtom } = await import('../../atoms/backendState.atoms.ts');
const { SubagentView } = await import('./SubagentView.tsx');
const { SubagentItemView } = await import('./transcript/chatItems/SubagentItemView.tsx');
const { SessionChatSurfaceProvider } = await import('./useSessionChatSurface.tsx');

afterEach(cleanup);

/** Opens the Subagent view the way a user does: by clicking the Subagent row in the parent's transcript. */
const openFromRow = (launchTargetOfChild: typeof CLAUDE | typeof CODEX) => {
  const registry = AtomRegistry.make();
  const child: SubagentSnapshot = {
    ...subagent('c1', 's1', { name: 'Spawned child' }),
    kind: 'spawned',
    launchTarget: launchTargetOfChild,
  };
  // The Selected session `s1` is on CODEX, so its Spawned subagent mirror lives in CODEX's snapshot (ADR 0011).
  updateHarnessSnapshot(registry, CODEX, () => harness([session('s1')], [child]));
  if (launchTargetOfChild !== CODEX) {
    updateHarnessSnapshot(registry, launchTargetOfChild, () => harness([session('c1')]));
  }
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
  fireEvent.click(screen.getAllByText('Spawned child')[0]);
  return registry;
};

describe('Subagent view opened from a row (#621)', () => {
  it('renders the view for a Spawned subagent on a different Provider than its parent', () => {
    const registry = openFromRow(CLAUDE);
    assert.isDefined(registry.get(subagentViewAtom));
    assert.isNotNull(screen.queryByLabelText('Subagent path'));
  });

  it('renders the view for a Spawned subagent on the same Provider as its parent', () => {
    openFromRow(CODEX);
    assert.isNotNull(screen.queryByLabelText('Subagent path'));
  });
});
