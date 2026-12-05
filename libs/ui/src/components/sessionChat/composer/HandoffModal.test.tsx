import { resolve } from 'node:path';

// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import type { ComponentProps } from 'react';
import { afterEach } from 'vitest';

import { advertise, CODEX } from '../../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { projectsAtom } from '../../../atoms/projects.atoms.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import type { ConfigOptionIndex } from '../../../host/configProbe.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { theme } from '../../../theme/themes.ts';
import { DirectoryPickerContext } from '../../DirectoryPickerContext.tsx';
import type { HandoffModalConfirm } from './HandoffModal.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
// The modal reads bound Atoms, so it loads only once the Host runtime is bound.
const { HandoffModal } = await import('./HandoffModal.tsx');

afterEach(cleanup);

const choices = (ids: readonly string[]) => ids.map(id => ({ id, name: id }));

/** A Config option index whose model and effort both carry a Recommended value that differs from the current one. */
const indexWithRecommendations: ConfigOptionIndex = {
  byModel: {
    opus: [
      {
        choices: choices(['opus', 'sonnet']),
        currentValue: 'opus',
        id: 'model',
        name: 'Model',
        recommendedValue: 'opus',
        type: 'select',
      },
      {
        choices: choices(['low', 'high']),
        currentValue: 'low',
        id: 'effort',
        name: 'Effort',
        recommendedValue: 'high',
        type: 'select',
      },
    ],
  },
  defaultModelId: 'opus',
  unavailableModelIds: [],
};

const PICKER = () => null;

/** The Project select's option labels, with the menu opened. */
const openProjectMenu = () => {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Project' }));
  return screen.getAllByRole('option');
};
const chooseProject = (name: string) => {
  fireEvent.click(openProjectMenu().find(option => option.textContent === name)!);
};
const SOURCE = { additionalDirectories: [resolve('/lib/a')], cwd: resolve('/p/main') };

const renderModal = (
  props: Partial<ComponentProps<typeof HandoffModal>> = {},
  options: { readonly picker?: boolean; readonly projects?: readonly string[]; readonly dirs?: boolean } = {},
) => {
  const confirmed: HandoffModalConfirm[] = [];
  const registry = AtomRegistry.make();
  registry.set(projectsAtom, options.projects ?? [resolve('/p/main'), resolve('/p/other')]);
  advertise(
    registry,
    CODEX,
    options.dirs === true ? { agentCapabilities: { sessionCapabilities: { additionalDirectories: {} } } } : {},
  );
  const ui = (
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <DirectoryPickerContext.Provider value={options.picker === true ? PICKER : undefined}>
          <HandoffModal
            getConfigOptionIndex={() => undefined}
            onCancel={() => undefined}
            onConfirm={arg => confirmed.push(arg)}
            open
            selectableLaunchTargets={[CODEX]}
            source={SOURCE}
            sourceLaunchTarget={CODEX}
            usableLaunchTargets={[CODEX]}
            {...props}
          />
        </DirectoryPickerContext.Provider>
      </ThemeProvider>
    </RegistryContext.Provider>
  );
  render(ui);
  return { confirmed, registry };
};

describe('HandoffModal location and background', () => {
  it('defaults to the source Project, no directory edit and foreground', () => {
    const { confirmed } = renderModal();
    assert.strictEqual(screen.getByLabelText<HTMLInputElement>('Run in background').checked, false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    assert.deepStrictEqual(confirmed, [
      { background: false, configValues: {}, location: { _tag: 'SourceProject' }, targetLaunchTarget: CODEX },
    ]);
  });

  it('lists the real Projects, the source first, and sends the chosen one', () => {
    const { confirmed } = renderModal();
    // The current Project is what the closed select shows by default.
    assert.strictEqual(screen.getByRole('combobox', { name: 'Project' }).textContent, 'main (current)');
    assert.deepStrictEqual(
      openProjectMenu().map(option => option.textContent),
      ['main (current)', 'other'],
    );
    fireEvent.click(screen.getByRole('option', { name: 'other' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    assert.deepStrictEqual(confirmed[0].location, { _tag: 'Project', project: resolve('/p/other') });
  });

  it('offers Add Project only where the host has a directory picker', () => {
    renderModal();
    assert.notInclude(
      openProjectMenu().map(option => option.textContent),
      'Add Project…',
    );
    cleanup();
    renderModal({}, { picker: true });
    assert.include(
      openProjectMenu().map(option => option.textContent),
      'Add Project…',
    );
  });

  it('sends the background choice', () => {
    const { confirmed } = renderModal();
    fireEvent.click(screen.getByLabelText('Run in background'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    assert.isTrue(confirmed[0].background);
  });

  it('edits the target directories, keeps the edit while the Project changes, and sends it only for the source Project', () => {
    const { confirmed } = renderModal({}, { dirs: true });
    fireEvent.click(screen.getByRole('button', { name: '+1 directories' }));
    fireEvent.click(screen.getByRole('button', { name: `Remove ${resolve('/lib/a')}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    chooseProject('other');
    assert.isNull(screen.queryByRole('button', { name: '+ directories' }));
    chooseProject('main (current)');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    assert.deepStrictEqual(confirmed[0].location, { _tag: 'SourceProject', additionalDirectories: [] });
  });

  it('shows an edited source list and sends no target override by default', () => {
    const { confirmed } = renderModal(
      { source: { additionalDirectories: [resolve('/lib/edited')], cwd: resolve('/p/main'), directoriesEdited: true } },
      { dirs: true },
    );
    assert.isNotNull(screen.getByRole('button', { name: '+1 directories' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    assert.deepStrictEqual(confirmed[0].location, { _tag: 'SourceProject' });
  });

  it('shows an edited, emptied source list as empty', () => {
    renderModal(
      { source: { additionalDirectories: [], cwd: resolve('/p/main'), directoriesEdited: true } },
      { dirs: true },
    );
    assert.isNull(screen.queryByRole('button', { name: '+1 directories' }));
  });

  it('hides directories when the target agent cannot take them', () => {
    renderModal({}, { dirs: false });
    assert.isNull(screen.queryByRole('button', { name: /directories/ }));
  });

  it('asks before discarding a saved retry, and only starts after the user agrees', () => {
    const { confirmed } = renderModal({ replacesPendingRetry: true });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    assert.deepStrictEqual(confirmed, []);
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    assert.deepStrictEqual(confirmed, []);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard and start' }));
    assert.strictEqual(confirmed.length, 1);
  });
});

describe('HandoffModal confirm', () => {
  it('fills Recommended values at submit when the seed predates the Config option index', () => {
    const confirmed: HandoffModalConfirm[] = [];
    const registry = AtomRegistry.make();
    let index: ConfigOptionIndex | undefined;
    const ui = () => (
      <RegistryContext.Provider value={registry}>
        <ThemeProvider theme={theme}>
          <HandoffModal
            getConfigOptionIndex={() => index}
            onCancel={() => undefined}
            onConfirm={arg => confirmed.push(arg)}
            open
            selectableLaunchTargets={[CODEX]}
            source={SOURCE}
            sourceLaunchTarget={CODEX}
            usableLaunchTargets={[CODEX]}
          />
        </ThemeProvider>
      </RegistryContext.Provider>
    );

    // Seeded with no index: `hardResetForAgent` yields `{}`.
    const view = render(ui());
    // The index arrives afterwards; the modal's seed is never redone.
    index = indexWithRecommendations;
    view.rerender(ui());
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    assert.deepStrictEqual(confirmed, [
      {
        background: false,
        configValues: { effort: 'high', model: 'opus' },
        location: { _tag: 'SourceProject' },
        targetLaunchTarget: CODEX,
      },
    ]);
  });
});
