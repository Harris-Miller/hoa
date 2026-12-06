// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, render, screen } from '@testing-library/react';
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

const renderRow = (depth: number | undefined) => {
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <SessionHistoryRow
          caption="Fresh start"
          depth={depth}
          entry={{ cwd: '/p', launchTarget: 'codex-acp', sessionId: 's', title: 'Child' }}
          onDeleteRequest={() => undefined}
          selected={false}
        />
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  return screen.getByRole('button', { name: /Child/ }).closest('li') as HTMLElement;
};

it.effect('a nested row shows its caption and is indented more than a root row', () =>
  Effect.sync(() => {
    const indentOf = (item: HTMLElement) => Number.parseFloat(getComputedStyle(item).paddingLeft || '0');
    const root = renderRow(undefined);
    const rootIndent = indentOf(root);
    assert.isNotNull(screen.getByText('Fresh start'));
    cleanup();
    assert.isAbove(indentOf(renderRow(2)), rootIndent);
  }),
);
