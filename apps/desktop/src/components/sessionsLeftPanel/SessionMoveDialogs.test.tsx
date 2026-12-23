import { resolve } from 'node:path';

// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { bindHostRuntime, createHostRuntime } from '@lib/ui/host-runtime';
import { mockHostLayer, seedHub } from '@lib/ui/testing';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

const OLD = resolve('/work/old');
const NEW = resolve('/work/new');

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
        onSelectDirectory(NEW);
        onClose();
      }}
      type="button"
    >
      Pick folder
    </button>
  ),
}));

bindHostRuntime(createHostRuntime(mockHostLayer));
const { MoveSessionsDialog, RelocateProjectDialog } = await import('./SessionMoveDialogs.tsx');

afterEach(cleanup);

const mount = Effect.fnUntraced(function* () {
  const registry = AtomRegistry.make();
  const { hub, projects } = yield* seedHub(registry, [OLD]);
  yield* hub.store
    .createTrackedSession({
      launchTarget: 'codex-acp',
      membership: { _tag: 'project', projectId: projects[0].id },
      origin: 'created',
      record: { cwd: OLD, sessionId: 's1', title: 'Fix the build' },
    })
    .pipe(Effect.orDie);
  const row = hub.store.listTrackedSessions({ launchTarget: 'codex-acp' }).pipe(
    Effect.orDie,
    Effect.map(rows => rows[0]),
  );
  return { hub, project: projects[0], registry, row };
});

const click = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
};
const enabled = (name: string) =>
  Effect.promise(() =>
    waitFor(() => {
      assert.isFalse(screen.getByRole<HTMLButtonElement>('button', { name }).disabled);
    }),
  );

describe('MoveSessionsDialog', () => {
  it.live('shows the sessions and the Project it will create, then saves both', () =>
    Effect.gen(function* () {
      const { registry, row } = yield* mount();
      const moved: boolean[] = [];
      render(
        <RegistryContext.Provider value={registry}>
          <MoveSessionsDialog
            entries={[{ cwd: OLD, launchTarget: 'codex-acp', sessionId: 's1' }]}
            onClose={() => undefined}
            onMoved={() => {
              moved.push(true);
            }}
          />
        </RegistryContext.Provider>,
      );
      fireEvent.click(screen.getByText('Pick folder'));
      yield* enabled('Move');
      assert.isNotNull(screen.queryByText(/Fix the build/u));
      assert.isNotNull(screen.queryByText(OLD));
      assert.isNotNull(screen.queryByText(NEW));
      assert.deepStrictEqual(
        screen.getAllByRole('button').map(button => button.textContent),
        ['Cancel', 'Reselect Folder', 'Move'],
      );
      assert.strictEqual(screen.getByLabelText<HTMLInputElement>('New Project name').value, 'new');

      click('Move');

      yield* Effect.promise(() =>
        waitFor(() => {
          assert.lengthOf(moved, 1);
        }),
      );
      assert.strictEqual((yield* row).reopenCwd, NEW);
    }).pipe(Effect.scoped),
  );
});

describe('RelocateProjectDialog', () => {
  it.live('stays open with the reason when the preview went stale', () =>
    Effect.gen(function* () {
      const { hub, project, registry, row } = yield* mount();
      const closed: boolean[] = [];
      render(
        <RegistryContext.Provider value={registry}>
          <RelocateProjectDialog
            onClose={() => {
              closed.push(true);
            }}
            project={project}
          />
        </RegistryContext.Provider>,
      );
      fireEvent.click(screen.getByText('Pick folder'));
      yield* enabled('Relocate');
      const current = yield* row;
      yield* hub.store
        .updateTrackedSession({
          launchTarget: 'codex-acp',
          payload: current.payload,
          revision: current.revision,
          sessionId: 's1',
        })
        .pipe(Effect.orDie);

      click('Relocate');

      yield* Effect.promise(() =>
        waitFor(() => {
          assert.include(screen.getByRole('alert').textContent, 'changed since this preview');
        }),
      );
      assert.lengthOf(closed, 0);
      assert.isNull((yield* row).reopenCwd);
    }).pipe(Effect.scoped),
  );
});
