// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';
import { theme } from '../../theme/themes.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionHistoryRow } = await import('./SessionHistoryRow.tsx');

afterEach(cleanup);

const registry = AtomRegistry.make();

const openMenu = (props: { projectId?: string; workstream?: { archived: boolean } }) => {
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <SessionHistoryRow
          entry={{ cwd: '/p', launchTarget: 'codex-acp', projectId: props.projectId, sessionId: 's', title: 'Child' }}
          onDeleteRequest={() => undefined}
          selected={false}
          workstream={props.workstream}
        />
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Session actions' }));
};

it.effect('a Workstream row menu offers Unlink', () =>
  Effect.sync(() => {
    openMenu({ projectId: 'p1', workstream: { archived: false } });
    const item = screen.getByRole('menuitem', { name: 'Unlink' });
    assert.isNull(item.getAttribute('aria-disabled'));
  }),
);

it.effect('Unlink is disabled when the session has no Project', () =>
  Effect.sync(() => {
    openMenu({ workstream: { archived: false } });
    assert.strictEqual(screen.getByRole('menuitem', { name: 'Unlink' }).getAttribute('aria-disabled'), 'true');
  }),
);

it.effect('a row outside a Workstream has no Unlink', () =>
  Effect.sync(() => {
    openMenu({ projectId: 'p1' });
    assert.isNull(screen.queryByRole('menuitem', { name: 'Unlink' }));
  }),
);
