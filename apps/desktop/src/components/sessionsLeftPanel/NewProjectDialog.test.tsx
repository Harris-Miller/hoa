// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { bindHostRuntime, createHostRuntime } from '@lib/ui/host-runtime';
import { mockHostLayer, seedHub } from '@lib/ui/testing';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

// The folder picker browses the real filesystem; here "Choose" picks a fixed folder.
vi.mock('./CreateSessionDirectoryPicker.tsx', () => ({
  CreateSessionDirectoryPicker: ({
    onClose,
    onSelectDirectory,
  }: {
    readonly onClose: () => void;
    readonly onSelectDirectory: (path: string) => void;
  }) => (
    <button
      onClick={() => {
        onSelectDirectory('/work/app');
        onClose();
      }}
      type="button"
    >
      Pick /work/app
    </button>
  ),
}));

bindHostRuntime(createHostRuntime(mockHostLayer));
const { projectsAtom, theme } = await import('@lib/ui');
const { NewProjectDialog } = await import('./NewProjectDialog.tsx');

afterEach(cleanup);

const mount = Effect.fnUntraced(function* (seeds: Parameters<typeof seedHub>[1], archive: boolean) {
  const registry = AtomRegistry.make();
  const { hub, projects } = yield* seedHub(registry, seeds);
  if (archive) yield* hub.store.archiveProject({ id: projects[0].id }).pipe(Effect.orDie);
  const closed: boolean[] = [];
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <NewProjectDialog
          onClientError={error => {
            throw error instanceof Error ? error : new Error(String(error));
          }}
          onClose={() => {
            closed.push(true);
          }}
        />
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  return { closed, registry };
});

const chooseFolder = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Choose…' }));
  fireEvent.click(screen.getByText('Pick /work/app'));
};

describe('NewProjectDialog', () => {
  it.live(
    'prefills Name from the folder, keeps Create disabled until a folder is chosen, and creates the Project',
    () =>
      Effect.gen(function* () {
        const { closed, registry } = yield* mount([], false);
        const create = screen.getByRole<HTMLButtonElement>('button', { name: 'Create' });
        assert.isTrue(create.disabled);
        chooseFolder();
        assert.strictEqual(screen.getByLabelText<HTMLInputElement>('Name').value, 'app');
        fireEvent.click(create);
        yield* Effect.promise(() =>
          waitFor(() => {
            assert.strictEqual(closed.length, 1);
          }),
        );
        assert.deepStrictEqual(
          registry.get(projectsAtom).map(project => [project.cwd, project.name]),
          [['/work/app', 'app']],
        );
      }).pipe(Effect.scoped),
  );

  it.live('refuses an identical Project with an explanation', () =>
    Effect.gen(function* () {
      const { closed } = yield* mount(['/work/app'], false);
      chooseFolder();
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      yield* Effect.promise(() =>
        screen.findByText(/A Project with this folder and these Additional directories already exists/u),
      );
      assert.strictEqual(closed.length, 0);
      assert.isNull(screen.queryByRole('button', { name: 'Unarchive' }));
    }).pipe(Effect.scoped),
  );

  it.live('offers to unarchive when the identical Project is archived', () =>
    Effect.gen(function* () {
      const { closed, registry } = yield* mount(['/work/app'], true);
      chooseFolder();
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      fireEvent.click(yield* Effect.promise(() => screen.findByRole('button', { name: 'Unarchive' })));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(closed.length, 1);
        }),
      );
      assert.isNull(registry.get(projectsAtom)[0].archivedAt);
    }).pipe(Effect.scoped),
  );

  it.live('hands the screen to the nested MUI picker and back with the dialog state kept', () =>
    Effect.gen(function* () {
      yield* mount([], false);
      fireEvent.click(screen.getByRole('button', { name: 'Edit…' }));
      // The Base UI dialog steps aside while a MUI dialog is up, so the two focus traps never compete.
      assert.isNull(screen.queryByRole('button', { name: 'Create' }));
      assert.isNotNull(screen.getByRole('dialog', { name: 'Additional directories' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      yield* Effect.promise(() => screen.findByRole('button', { name: 'Create' }));
      chooseFolder();
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(screen.getByLabelText<HTMLInputElement>('Folder').value, '/work/app');
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.live('hands the screen to the nested MUI picker and back with the dialog state kept', () =>
    Effect.gen(function* () {
      yield* mount([], false);
      fireEvent.click(screen.getByRole('button', { name: 'Edit…' }));
      // The Base UI dialog steps aside while a MUI dialog is up, so the two focus traps never compete.
      assert.isNull(screen.queryByRole('button', { name: 'Create' }));
      assert.isNotNull(screen.getByRole('dialog', { name: 'Additional directories' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      yield* Effect.promise(() => screen.findByRole('button', { name: 'Create' }));
      chooseFolder();
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(screen.getByLabelText<HTMLInputElement>('Folder').value, '/work/app');
        }),
      );
    }).pipe(Effect.scoped),
  );
});
