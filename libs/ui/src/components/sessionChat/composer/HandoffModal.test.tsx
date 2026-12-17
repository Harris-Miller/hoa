import { resolve } from 'node:path';

// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import type { ComponentProps } from 'react';
import { afterEach } from 'vitest';

import { advertise, CODEX } from '../../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { projectsAtom } from '../../../atoms/projectsState.atoms.ts';
import { userSettingsDocumentAtom } from '../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import type { ConfigOptionIndex } from '../../../host/configProbe.ts';
import { DEFAULT_SEED_TEXT } from '../../../host/handoffDocument.ts';
import { directoryProject } from '../../../host/project.testing.ts';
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

const PICKER = ({ onClose, onSelect }: { onClose: () => void; onSelect: (directory: string) => void }) => (
  <div aria-label="Picker" role="dialog">
    <button
      onClick={() => {
        onSelect(resolve('/p/other'));
        onClose();
      }}
      type="button"
    >
      Choose other
    </button>
    <button onClick={onClose} type="button">
      Cancel picker
    </button>
  </div>
);

/** The Project select's option labels, with the menu opened. */
const openProjectMenu = () => {
  const trigger = screen.getByRole('combobox', { name: 'Project' });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  return screen.getAllByRole('option');
};
const pickOption = (name: string) => {
  const option = openProjectMenu().find(candidate => candidate.textContent?.startsWith(name))!;
  option.focus();
  fireEvent.keyDown(option, { key: 'Enter' });
};
const chooseProject = async (name: string) => {
  const option = openProjectMenu().find(candidate => candidate.textContent?.startsWith(name))!;
  option.focus();
  fireEvent.keyDown(option, { key: 'Enter' });
  await waitFor(() => {
    assert.include(screen.getByRole('combobox', { name: 'Project' }).textContent, name);
  });
};
/** The ids of the Projects the modal under test lists, by cwd. */
const projectIds = new Map<string, string>();
const SOURCE = { additionalDirectories: [resolve('/lib/a')], cwd: resolve('/p/main') };

const renderModal = (
  props: Partial<ComponentProps<typeof HandoffModal>> = {},
  options: { readonly picker?: boolean; readonly projects?: readonly string[]; readonly dirs?: boolean } = {},
) => {
  const confirmed: HandoffModalConfirm[] = [];
  const registry = AtomRegistry.make();
  const projects = (options.projects ?? [resolve('/p/main'), resolve('/p/other')]).map(cwd => directoryProject(cwd));
  registry.set(projectsAtom, projects);
  projectIds.clear();
  for (const project of projects) projectIds.set(project.cwd ?? '', project.id);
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

describe('HandoffModal dismissal', () => {
  it('Escape cancels without confirming', async () => {
    let cancelled = 0;
    const { confirmed } = renderModal({
      onCancel: () => {
        cancelled += 1;
      },
    });
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    await waitFor(() => {
      assert.strictEqual(cancelled, 1);
    });
    assert.deepStrictEqual(confirmed, []);
  });
});

describe('HandoffModal layout', () => {
  it('constrains the dialog to the viewport and scrolls its content', async () => {
    renderModal();
    const dialog = await screen.findByRole('dialog');
    assert.include(dialog.className, 'max-h-[calc(100svh-2rem)]');
    assert.include(dialog.className, 'overflow-y-auto');
  });

  it('disables archived Projects in the Project menu', () => {
    const { registry } = renderModal();
    const other = projectIds.get(resolve('/p/other')) ?? '';
    registry.set(userSettingsDocumentAtom, AsyncResult.success({ showArchived: true }));
    registry.set(projectsAtom, [
      directoryProject(resolve('/p/main')),
      { ...directoryProject(resolve('/p/other')), archivedAt: 1, id: other },
    ]);
    const options = openProjectMenu();
    const archived = options.find(option => option.textContent?.startsWith('other'))!;
    assert.strictEqual(archived.getAttribute('aria-disabled'), 'true');
  });
});

describe('HandoffModal location and background', () => {
  it('defaults to the source Project, no directory edit and foreground', () => {
    const { confirmed } = renderModal();
    assert.strictEqual(
      screen.getByRole('checkbox', { name: 'Run in background' }).getAttribute('aria-checked'),
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    assert.deepStrictEqual(confirmed, [
      {
        background: false,
        configValues: {},
        location: { _tag: 'SourceProject' },
        mode: 'continue',
        seedText: DEFAULT_SEED_TEXT,
        targetLaunchTarget: CODEX,
      },
    ]);
  });

  it('lists the real Projects, the source first, and sends the chosen one', async () => {
    const { confirmed } = renderModal();
    // The current Project is what the closed select shows by default.
    assert.include(screen.getByRole('combobox', { name: 'Project' }).textContent, 'main (current)');
    assert.deepStrictEqual(
      openProjectMenu().map(option => option.textContent),
      ['main (current)', 'other'],
    );
    await chooseProject('other');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    assert.deepStrictEqual(confirmed[0].location, {
      _tag: 'Project',
      project: projectIds.get(resolve('/p/other')) ?? '',
    });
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
    fireEvent.click(screen.getByRole('checkbox', { name: 'Run in background' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    assert.isTrue(confirmed[0].background);
  });

  it('edits the target directories, keeps the edit while the Project changes, and sends it only for the source Project', async () => {
    const { confirmed } = renderModal({}, { dirs: true });
    fireEvent.click(screen.getByRole('button', { name: '+1 directories' }));
    fireEvent.click(screen.getByRole('button', { name: `Remove ${resolve('/lib/a')}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await chooseProject('other');
    assert.isNull(screen.queryByRole('button', { name: '+ directories' }));
    await chooseProject('main (current)');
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

  it('offers the directories button even when the source has none', () => {
    renderModal({ source: { additionalDirectories: [], cwd: resolve('/p/main') } }, { dirs: true });
    assert.isNotNull(screen.getByRole('button', { name: '+ directories' }));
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
        mode: 'continue',
        seedText: DEFAULT_SEED_TEXT,
        targetLaunchTarget: CODEX,
      },
    ]);
  });
});

describe('HandoffModal modes', () => {
  const confirmAfter = (confirmed: HandoffModalConfirm[]) => {
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    return confirmed[0];
  };

  it('offers visible modes and prefills the seed text with the mode default', () => {
    renderModal();
    const names = screen.getAllByRole('button').map(button => button.textContent);
    for (const label of ['Continue', 'Second opinion', 'Fresh start']) {
      assert.include(names, label);
    }
    assert.isNull(screen.queryByRole('button', { name: 'Implement plan' }));
    assert.strictEqual(screen.getByLabelText<HTMLTextAreaElement>('Seed text').value, DEFAULT_SEED_TEXT);
  });

  it('an edited seed text is sent for that mode only', () => {
    const { confirmed } = renderModal();
    fireEvent.change(screen.getByLabelText('Seed text'), { target: { value: 'Do X.' } });
    assert.strictEqual(confirmAfter(confirmed).seedText, 'Do X.');
  });

  it('uses the User settings default seed text for a mode', () => {
    const { confirmed, registry } = renderModal();
    registry.set(
      userSettingsDocumentAtom,
      AsyncResult.success({ handoffModes: { fresh_start: { seedText: 'Go on.' } } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fresh start' }));
    assert.strictEqual(confirmAfter(confirmed).seedText, 'Go on.');
  });
});

describe('HandoffModal nested modal focus return', () => {
  it('keeps the form and focuses Add Project\u2019s Project select when its picker is cancelled', async () => {
    renderModal({}, { picker: true });
    fireEvent.change(screen.getByRole('textbox', { name: 'Seed text' }), { target: { value: 'my seed' } });
    pickOption('Add Project…');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel picker' }));
    const trigger = await screen.findByRole('combobox', { name: 'Project' });
    await waitFor(() => {
      assert.strictEqual(document.activeElement, trigger);
    });
    assert.strictEqual(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Seed text' }).value, 'my seed');
  });

  it('focuses the Project select after a picked directory is selected', async () => {
    renderModal({}, { picker: true });
    pickOption('Add Project…');
    fireEvent.click(await screen.findByRole('button', { name: 'Choose other' }));
    const trigger = await screen.findByRole('combobox', { name: 'Project' });
    await waitFor(() => {
      assert.strictEqual(document.activeElement, trigger);
    });
  });

  it('focuses the directories button when the directories editor closes', async () => {
    renderModal({}, { dirs: true });
    const open = screen.getByRole('button', { name: /director/i });
    open.focus();
    fireEvent.click(open);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      assert.strictEqual(document.activeElement, screen.getByRole('button', { name: /director/i }));
    });
  });
});
