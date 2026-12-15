// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { commandCatalogAtom } from '../../atoms/backendState.atoms.ts';
import { userSettingsDocumentAtom } from '../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { theme } from '../../theme/themes.ts';
import { ProviderSkillsSection } from './ProviderSkillsSection.tsx';

// The bound atom needs a Host runtime; swap in one that writes the User settings document directly.
vi.mock('../../atoms/boundHarnessAtoms.ts', async () => {
  const { Effect } = await import('effect');
  const { AsyncResult: R, Atom: A } = await import('effect/reactivity');
  const doc = await import('../../atoms/userSettings/userSettingsDocument.atoms.ts');
  return {
    commandVisibilityPrefsAtom: doc.commandVisibilityPrefsAtom,
    setCommandVisibilityPrefsAtomFn: A.fn((arg: { prefs: never }, get) => {
      get.registry.set(
        doc.userSettingsDocumentAtom,
        R.success(
          doc.withCommandVisibilityPrefs(
            doc.unwrapUserSettings(get.registry.get(doc.userSettingsDocumentAtom)),
            arg.prefs,
          ),
        ),
      );
      return Effect.void;
    }),
  };
});

afterEach(() => {
  cleanup();
});

const mount = (settings: Record<string, unknown> = {}) => {
  const registry = AtomRegistry.make();
  registry.set(userSettingsDocumentAtom, AsyncResult.success(settings));
  registry.set(commandCatalogAtom('codex-acp'), {
    commands: [
      { description: 'Terse mode', isSkill: true, name: '$caveman' },
      { isSkill: false, name: 'status' },
      { isSkill: true, name: '$solo' },
    ],
  });
  registry.set(commandCatalogAtom('claude-agent-acp'), {
    commands: [
      { description: 'Mine (user)', isSkill: false, name: 'mine' },
      { description: 'Repo (project)', isSkill: false, name: 'repo' },
      { isSkill: false, name: 'docs:pdf' },
    ],
  });
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <ProviderSkillsSection activeTargets={['codex-acp', 'claude-agent-acp']} />
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  return { settingsNow: () => registry.get(userSettingsDocumentAtom) };
};

const selectScope = (label: string) => {
  const trigger = screen.getByRole('combobox', { name: 'Scope' });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const option = screen.getByRole('option', { name: label });
  option.focus();
  fireEvent.keyDown(option, { key: 'Enter' });
};

describe('ProviderSkillsSection', () => {
  it('All view: a switch hides a command for every provider, and Unhide all clears it', () => {
    const { settingsNow } = mount();
    fireEvent.click(screen.getByLabelText('Show caveman'));
    assert.deepStrictEqual((settingsNow() as { value: { hiddenCommands?: string[] } }).value.hiddenCommands, [
      'caveman',
    ]);
    fireEvent.click(screen.getByText('Unhide all (1)'));
    assert.isUndefined((settingsNow() as { value: { hiddenCommands?: string[] } }).value.hiddenCommands);
  });

  it('Provider view: Inherit shows what it resolves to, and Show writes a sticky override', () => {
    const { settingsNow } = mount({ hiddenCommands: ['caveman'] });
    selectScope('Codex');
    assert.isNotNull(screen.queryAllByText('Inherit (hidden)')[0]);
    fireEvent.click(within(screen.getByLabelText('caveman visibility')).getByText('Show'));
    assert.deepStrictEqual((settingsNow() as { value: { commandOverrides?: unknown } }).value.commandOverrides, {
      'codex-acp': { caveman: 'show' },
    });
    fireEvent.click(screen.getByText('Reset to All (1)'));
    assert.isUndefined((settingsNow() as { value: { commandOverrides?: unknown } }).value.commandOverrides);
  });

  it('Provider view: switching scope lists that provider only, and Hide writes an explicit override', () => {
    const { settingsNow } = mount();
    selectScope('Codex');
    assert.isNotNull(screen.queryByText('status'));
    assert.isNotNull(screen.getByLabelText('status visibility'));
    fireEvent.click(within(screen.getByLabelText('status visibility')).getByText('Hide'));
    assert.deepStrictEqual((settingsNow() as { value: { commandOverrides?: unknown } }).value.commandOverrides, {
      'codex-acp': { status: 'hide' },
    });
  });

  it('groups rows by source: Built-in, Global, Project, each Plugin, then Other', () => {
    mount();
    const titles = screen
      .getAllByText(/^(Built-in|Global|Project|Plugin: .+|Other) \(\d+\)$/)
      .map(el => el.textContent);
    assert.deepStrictEqual(titles, ['Built-in (1)', 'Global (1)', 'Project (1)', 'Plugin: docs (1)', 'Other (2)']);
  });

  it('a group checkbox hides every row of that source for all providers', () => {
    const { settingsNow } = mount();
    fireEvent.click(screen.getByLabelText('Show all Plugin: docs'));
    assert.deepStrictEqual((settingsNow() as { value: { hiddenCommands?: unknown } }).value.hiddenCommands, [
      'docs:pdf',
    ]);
  });

  it('Provider view: Reset to All (n) clears only that provider overrides', () => {
    const { settingsNow } = mount({
      commandOverrides: { 'claude-agent-acp': { caveman: 'hide' }, 'codex-acp': { status: 'hide' } },
    });
    selectScope('Codex (1)');
    fireEvent.click(screen.getByText('Reset to All (1)'));
    assert.deepStrictEqual((settingsNow() as { value: { commandOverrides?: unknown } }).value.commandOverrides, {
      'claude-agent-acp': { caveman: 'hide' },
    });
  });

  it('Provider view: the group checkbox pins an explicit override, even where All already matches', () => {
    const { settingsNow } = mount({
      hiddenCommands: ['caveman'],
      commandOverrides: { 'codex-acp': { caveman: 'show' } },
    });
    selectScope('Codex (1)');
    fireEvent.click(screen.getByLabelText('Show all Other'));
    assert.deepStrictEqual((settingsNow() as { value: { commandOverrides?: unknown } }).value.commandOverrides, {
      'codex-acp': { caveman: 'hide', solo: 'hide' },
    });
  });

  it('Provider view: the visibility group moves between Show, Hide and Inherit', () => {
    const { settingsNow } = mount({ commandOverrides: { 'codex-acp': { status: 'show' } } });
    selectScope('Codex (1)');
    const group = within(screen.getByLabelText('status visibility'));
    fireEvent.click(group.getByText('Hide'));
    assert.deepStrictEqual((settingsNow() as { value: { commandOverrides?: unknown } }).value.commandOverrides, {
      'codex-acp': { status: 'hide' },
    });
    fireEvent.click(group.getByText(/^Inherit/));
    assert.isUndefined((settingsNow() as { value: { commandOverrides?: unknown } }).value.commandOverrides);
  });
});
