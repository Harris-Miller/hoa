// @vitest-environment happy-dom
import { resolve } from 'node:path';

import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { bindHostRuntime, createHostRuntime } from '@lib/ui/host-runtime';
import { mockHostLayer, seedHub } from '@lib/ui/testing';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { DirectoryPickerContext, pendingWorkstreamAtom, refreshWorkstreams, virtualSessionAtom, workstreamsAtom } =
  await import('@lib/ui');
const { WorkstreamMenu } = await import('./WorkstreamMenu.tsx');

afterEach(cleanup);

const APP = resolve('work', 'app');
const LIB = resolve('work', 'lib');
const ANYWHERE = resolve('anywhere');

/** A stand-in for the host's directory picker: "Pick" selects one fixed folder, as the real picker's Select does. */
const fakePicker = (directory: string) => {
  const Picker: Parameters<typeof DirectoryPickerContext.Provider>[0]['value'] = ({ onClose, onSelect }) => (
    <button
      onClick={() => {
        onSelect(directory);
        onClose();
      }}
      type="button"
    >
      Pick {directory}
    </button>
  );
  return Picker;
};

const mount = Effect.fnUntraced(function* (options: {
  readonly default?: { readonly additionalDirectories: readonly string[]; readonly cwd: string };
  readonly picker?: string;
  readonly projects: Parameters<typeof seedHub>[1];
}) {
  const registry = AtomRegistry.make();
  const { hub, projects } = yield* seedHub(registry, options.projects);
  const created = yield* hub.store.createWorkstream({ name: 'W' }).pipe(Effect.orDie);
  if (options.default !== undefined) {
    yield* hub.store
      .setWorkstreamDefault({ id: created.id, value: { _tag: 'directories', ...options.default } })
      .pipe(Effect.orDie);
  }
  yield* refreshWorkstreams(registry).pipe(Effect.orDie);
  const [ws] = registry.get(workstreamsAtom);
  if (ws === undefined) throw new Error('no Workstream');
  const errors: unknown[] = [];
  const picker = options.picker === undefined ? undefined : fakePicker(options.picker);
  render(
    <RegistryContext.Provider value={registry}>
      <DirectoryPickerContext.Provider value={picker}>
        <WorkstreamMenu
          onClientError={error => {
            errors.push(error);
          }}
          onEdit={() => undefined}
          ws={ws}
        />
      </DirectoryPickerContext.Provider>
    </RegistryContext.Provider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Workstream actions' }));
  return { errors, hub, projects, registry, ws };
});

describe('New session on a Workstream', () => {
  it.effect('starts directly in the default, with no Project picker', () =>
    Effect.gen(function* () {
      const { errors, registry, ws } = yield* mount({
        default: { additionalDirectories: [LIB], cwd: APP },
        projects: [APP],
      });
      fireEvent.click(screen.getByRole('menuitem', { name: 'New session' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(registry.get(virtualSessionAtom)?.cwd, APP);
        }),
      );
      const blob = registry.get(virtualSessionAtom);
      assert.deepStrictEqual(blob?.additionalDirectories, [LIB]);
      assert.deepStrictEqual(registry.get(pendingWorkstreamAtom), {
        blobId: blob?.id ?? '',
        exactProject: true,
        workstreamId: ws.id,
      });
      assert.isNull(screen.queryByRole('menuitem', { name: 'app' }));
      assert.deepStrictEqual(errors, []);
    }).pipe(Effect.scoped),
  );

  it.effect('without a default only the "New session in" fallback exists', () =>
    Effect.gen(function* () {
      yield* mount({ projects: [APP] });
      assert.isNull(screen.queryByRole('menuitem', { name: 'New session' }));
      assert.isNotNull(screen.getByRole('menuitem', { name: /New session in/u }));
    }).pipe(Effect.scoped),
  );

  it.effect('offers "Choose a directory…" even with no Projects, and starts there', () =>
    Effect.gen(function* () {
      const { errors, registry, ws } = yield* mount({ picker: ANYWHERE, projects: [] });
      const item = screen.getByRole('menuitem', { name: /New session in/u });
      assert.isFalse(item.hasAttribute('aria-disabled'));
      fireEvent.click(item);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Choose a directory…' }));
      // The picker opens once the menu has finished closing.
      fireEvent.click(yield* Effect.promise(() => screen.findByText(`Pick ${ANYWHERE}`)));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(registry.get(virtualSessionAtom)?.cwd, ANYWHERE);
        }),
      );
      assert.strictEqual(registry.get(pendingWorkstreamAtom)?.workstreamId, ws.id);
      assert.isUndefined(registry.get(virtualSessionAtom)?.projectId);
      assert.deepStrictEqual(errors, []);
    }).pipe(Effect.scoped),
  );

  it.effect('without a host directory picker the option is not offered', () =>
    Effect.gen(function* () {
      yield* mount({ projects: [APP] });
      fireEvent.click(screen.getByRole('menuitem', { name: /New session in/u }));
      assert.isNotNull(screen.getByRole('menuitem', { name: 'app' }));
      assert.isNull(screen.queryByRole('menuitem', { name: 'Choose a directory…' }));
    }).pipe(Effect.scoped),
  );

  it.effect('without a picker and without Projects there is nowhere to start', () =>
    Effect.gen(function* () {
      yield* mount({ projects: [] });
      assert.isTrue(screen.getByRole('menuitem', { name: /New session in/u }).hasAttribute('aria-disabled'));
    }).pipe(Effect.scoped),
  );
});

describe('the default folders dialog', () => {
  it.effect('prefills from a Project, saves a copy, and survives the Project being archived', () =>
    Effect.gen(function* () {
      const { errors, hub, projects, registry } = yield* mount({
        projects: [{ additionalDirectories: [LIB], cwd: APP, name: 'App' }],
      });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Default folders…' }));
      // The dialog opens once the menu has finished closing.
      const trigger = yield* Effect.promise(() => screen.findByRole('combobox', { name: 'Prefill from a Project' }));
      trigger.focus();
      fireEvent.keyDown(trigger, { key: 'ArrowDown' });
      const option = yield* Effect.promise(() => screen.findByRole('option', { name: /App/u }));
      option.focus();
      fireEvent.keyDown(option, { key: 'Enter' });
      yield* Effect.promise(() => screen.findByText(APP));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(registry.get(workstreamsAtom)[0]?.defaultCwd, APP);
        }),
      );
      assert.deepStrictEqual(registry.get(workstreamsAtom)[0]?.defaultAdditionalDirectories, [LIB]);
      yield* hub.store.archiveProject({ id: projects[0].id }).pipe(Effect.orDie);
      yield* refreshWorkstreams(registry).pipe(Effect.orDie);
      assert.strictEqual(registry.get(workstreamsAtom)[0]?.defaultCwd, APP);
      assert.deepStrictEqual(errors, []);
    }).pipe(Effect.scoped),
  );

  it.effect('chooses folders directly', () =>
    Effect.gen(function* () {
      const { errors, registry } = yield* mount({ picker: ANYWHERE, projects: [] });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Default folders…' }));
      fireEvent.click(yield* Effect.promise(() => screen.findByRole('button', { name: 'Choose folder…' })));
      fireEvent.click(yield* Effect.promise(() => screen.findByText(`Pick ${ANYWHERE}`)));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(registry.get(workstreamsAtom)[0]?.defaultCwd, ANYWHERE);
        }),
      );
      assert.deepStrictEqual(errors, []);
    }).pipe(Effect.scoped),
  );

  it.effect('clears the default', () =>
    Effect.gen(function* () {
      const { errors, registry } = yield* mount({
        default: { additionalDirectories: [], cwd: APP },
        projects: [],
      });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Default folders…' }));
      fireEvent.click(yield* Effect.promise(() => screen.findByRole('button', { name: 'Clear default' })));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isNull(registry.get(workstreamsAtom)[0]?.defaultCwd);
        }),
      );
      assert.deepStrictEqual(errors, []);
    }).pipe(Effect.scoped),
  );
});
