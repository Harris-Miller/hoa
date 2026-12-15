// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { updateHarnessSnapshot } from '../../atoms/harnessSnapshot.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { NO_AGENT_CAPABILITIES } from '../../host/agentCapabilities.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';
import { theme } from '../../theme/themes.ts';

// The settings file the User-settings atom reloads from keeps Codex enabled.
const settingsFs = layerNoop({
  exists: () => Effect.succeed(true),
  makeDirectory: () => Effect.void,
  readFileString: () => Effect.succeed('{"providerEnabled":{"codex-acp":true}}'),
  writeFileString: () => Effect.void,
});
bindHostRuntime(createHostRuntime(Layer.mergeAll(mockHostLayer, settingsFs)));
const { BulkActionBar } = await import('./BulkActionBar.tsx');
const { ConfirmSessionDeleteDialog } = await import('./ConfirmSessionDeleteDialog.tsx');
const { useSessionDeleteRequest } = await import('./useSessionDeleteRequest.ts');
const { BulkSelectToggle } = await import('./BulkSelectToggle.tsx');
const { SessionHistoryRow } = await import('./SessionHistoryRow.tsx');
const { useBulkSessionSelection } = await import('./useBulkSessionSelection.ts');
const { enableProviders } = await import('../../atoms/fakeAgent.testing.ts');

afterEach(cleanup);

const entries = [
  { cwd: '/p', launchTarget: 'codex-acp' as const, sessionId: 'a', title: 'Alpha' },
  { cwd: '/p', launchTarget: 'codex-acp' as const, sessionId: 'b', title: 'Beta' },
];

const readyRegistry = () => {
  const registry = AtomRegistry.make();
  enableProviders(registry, ['codex-acp']);
  updateHarnessSnapshot(registry, 'codex-acp', snapshot => ({
    ...snapshot,
    agentCapabilities: { ...NO_AGENT_CAPABILITIES, sessionRename: true },
    phase: 'ready',
    sessionHistory: entries,
  }));
  return registry;
};

const wrap = (registry: AtomRegistry.AtomRegistry, children: React.ReactNode) =>
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>{children}</ThemeProvider>
    </RegistryContext.Provider>,
  );

const openMenu = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Session actions' }));
};

it.effect('a row menu asks to delete its session once it has closed', () =>
  Effect.gen(function* () {
    const onDeleteRequest = vi.fn();
    wrap(readyRegistry(), <SessionHistoryRow entry={entries[0]} onDeleteRequest={onDeleteRequest} selected={false} />);
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.deepStrictEqual(onDeleteRequest.mock.calls, [[entries[0]]]);
      }),
    );
  }),
);

it.effect('Rename from the row menu opens the title input focused', () =>
  Effect.gen(function* () {
    wrap(readyRegistry(), <SessionHistoryRow entry={entries[0]} onDeleteRequest={() => undefined} selected={false} />);
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = yield* Effect.promise(() => screen.findByRole('textbox', { name: 'Session title' }));
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.strictEqual(document.activeElement, input);
      }),
    );
  }),
);

// The same composition as the VS Code and desktop history lists: rows plus the delete confirmation they share.
const RowsWithDelete = () => {
  const { clearDeleteTarget, deleteTarget, requestDelete } = useSessionDeleteRequest();
  return (
    <>
      <ul>
        {entries.map(entry => (
          <SessionHistoryRow entry={entry} key={entry.sessionId} onDeleteRequest={requestDelete} selected={false} />
        ))}
      </ul>
      <ConfirmSessionDeleteDialog onCancel={clearDeleteTarget} target={deleteTarget} />
    </>
  );
};

it.effect('Delete from a row menu opens the confirmation with focus inside it', () =>
  Effect.gen(function* () {
    wrap(readyRegistry(), <RowsWithDelete />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Session actions' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    const dialog = yield* Effect.promise(() => screen.findByRole('dialog'));
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.isTrue(dialog.contains(document.activeElement));
      }),
    );
  }),
);

it.effect('Escape cancels a title edit without leaving the row stuck editing', () =>
  Effect.gen(function* () {
    wrap(readyRegistry(), <SessionHistoryRow entry={entries[0]} onDeleteRequest={() => undefined} selected={false} />);
    fireEvent.doubleClick(screen.getByText('Alpha'));
    const input = screen.getByRole('textbox', { name: 'Session title' });
    fireEvent.keyDown(input, { key: 'Escape' });
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.isNull(screen.queryByRole('textbox', { name: 'Session title' }));
      }),
    );
  }),
);

const BulkHarness = () => {
  const bulk = useBulkSessionSelection(entries);
  return (
    <>
      <BulkSelectToggle active={bulk.active} onToggle={bulk.toggleMode} />
      <BulkActionBar selection={bulk} />
      {entries.map(entry => (
        <SessionHistoryRow
          entry={entry}
          key={entry.sessionId}
          onDeleteRequest={() => undefined}
          selected={false}
          selection={
            bulk.active
              ? {
                  checked: bulk.isSelected(entry),
                  onToggle: () => {
                    bulk.toggle(entry);
                  },
                }
              : undefined
          }
        />
      ))}
    </>
  );
};

it.effect('bulk select shows the count, selects all and confirms a delete', () =>
  Effect.gen(function* () {
    wrap(readyRegistry(), <BulkHarness />);
    const toggle = screen.getByRole('button', { name: 'Select sessions' });
    assert.strictEqual(toggle.getAttribute('aria-pressed'), 'false');
    fireEvent.click(toggle);
    assert.strictEqual(screen.getByRole('button', { name: 'Select sessions' }).getAttribute('aria-pressed'), 'true');
    assert.isNotNull(screen.getByText('0 selected'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Alpha' }));
    assert.isNotNull(screen.getByText('1 selected'));
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    assert.isNotNull(screen.getByText('2 selected'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete (2)' }));
    const dialog = yield* Effect.promise(() => screen.findByRole('dialog'));
    assert.include(dialog.textContent, 'Delete 2 sessions?');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.isNull(screen.queryByRole('dialog'));
      }),
    );
    // Clear empties the selection but stays in bulk mode.
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    assert.isNotNull(screen.getByText('0 selected'));
  }),
);
