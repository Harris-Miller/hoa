// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Deferred, Effect } from 'effect';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { configOptionIndexAtom } from '../../atoms/backendState.atoms.ts';
import { updateHarnessSnapshot } from '../../atoms/harnessSnapshot.ts';
import { userSettingsDocumentAtom } from '../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { initialSessionSnapshot } from '../../host/acpSessionBootstrap.ts';
import { configOptionIndexFromProbeResponses, modelSelectOption } from '../../host/configOptionIndexFixtures.ts';
import { theme } from '../../theme/themes.ts';
import { orderAfterDrop, ProviderModelsSection } from './ProviderModelsSection.tsx';

const rescan = vi.hoisted(() => ({
  args: [] as unknown[],
  run: undefined as undefined | (() => import('effect').Effect.Effect<unknown, unknown>),
}));

// The bound atom needs a Host runtime; swap in one that writes the User settings document directly.
vi.mock('../../atoms/boundHarnessAtoms.ts', async () => {
  const { AsyncResult: R, Atom: A } = await import('effect/reactivity');
  const doc = await import('../../atoms/userSettings/userSettingsDocument.atoms.ts');
  return {
    modelPickerPrefsAtom: doc.modelPickerPrefsAtom,
    rescanModelsAtomFn: A.family(() =>
      A.fn((arg: unknown) => {
        rescan.args.push(arg);
        return rescan.run!();
      }),
    ),
    setModelPickerPrefsAtom: A.writable(
      () => undefined,
      (ctx, arg: { launchTarget: never; prefs: never }) => {
        ctx.set(
          doc.userSettingsDocumentAtom,
          R.success(
            doc.withModelPickerPrefs(
              doc.unwrapUserSettings(ctx.get(doc.userSettingsDocumentAtom)),
              arg.launchTarget,
              arg.prefs,
            ),
          ),
        );
      },
    ),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const mount = (modelIds: readonly string[] | undefined, settings: Record<string, unknown> = {}, turns = 0) => {
  const registry = AtomRegistry.make();
  rescan.args = [];
  if (turns > 0) {
    updateHarnessSnapshot(registry, 'codex-acp', current => ({
      ...current,
      sessions: Object.fromEntries(
        Array.from({ length: turns }, (_, i) => [
          `s${i}`,
          { ...initialSessionSnapshot(`s${i}`, 'active'), pendingClientRequest: 'prompt' as const },
        ]),
      ),
    }));
  }
  registry.set(userSettingsDocumentAtom, AsyncResult.success(settings));
  if (modelIds !== undefined) {
    registry.set(
      configOptionIndexAtom('codex-acp'),
      configOptionIndexFromProbeResponses(modelIds[0], {
        [modelIds[0]]: { configOptions: [modelSelectOption(modelIds[0], modelIds)] },
      }),
    );
  }
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <ProviderModelsSection launchTarget="codex-acp" />
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  const settingsNow = () => registry.get(userSettingsDocumentAtom);
  return { settingsNow };
};

/** Lets dnd-kit's microtask/animation-frame work settle between key presses. */
const tick = () =>
  new Promise<void>(resolve => {
    setTimeout(resolve, 50);
  });

const names = () => screen.getAllByLabelText(/^Show /).map(el => el.getAttribute('aria-label'));

describe('ProviderModelsSection', () => {
  it('shows an empty state without a cached Config option index', () => {
    mount(undefined);
    assert.isNotNull(screen.queryByText('Models appear after this provider first connects.'));
  });

  it('lists models in Model order with Hidden models last, and the count', () => {
    mount(['a', 'b', 'c'], { hiddenModels: { 'codex-acp': ['a'] }, modelOrder: { 'codex-acp': ['c'] } });
    assert.deepStrictEqual(names(), ['Show c', 'Show b', 'Show a']);
    assert.isNotNull(screen.queryByText('3 models · 1 hidden'));
    assert.isNotNull(screen.queryByText('Hidden from picker'));
  });

  it('writes hiddenModels when a switch is turned off', () => {
    const { settingsNow } = mount(['a', 'b']);
    fireEvent.click(screen.getByLabelText('Show a'));
    const value = AsyncResult.isSuccess(settingsNow()) ? settingsNow() : undefined;
    assert.deepStrictEqual((value as { value: { hiddenModels?: unknown } }).value.hiddenModels, {
      'codex-acp': ['a'],
    });
  });

  it('Disable all then Enable all', () => {
    mount(['a', 'b']);
    fireEvent.click(screen.getByRole('button', { name: 'Disable all' }));
    assert.isNotNull(screen.queryByText('2 models · 2 hidden'));
    fireEvent.click(screen.getByRole('button', { name: 'Enable all' }));
    assert.isNotNull(screen.queryByText('2 models · 0 hidden'));
  });

  it('resets a custom Model order', () => {
    mount(['a', 'b', 'c'], { modelOrder: { 'codex-acp': ['b', 'a', 'c'] } });
    assert.deepStrictEqual(names(), ['Show b', 'Show a', 'Show c']);
    fireEvent.click(screen.getByRole('button', { name: 'Reset order' }));
    assert.deepStrictEqual(names(), ['Show a', 'Show b', 'Show c']);
  });

  it('reorders with the dnd-kit keyboard sensor on the handle', async () => {
    Object.assign(document, { getAnimations: () => [] });
    mount(['a', 'b', 'c']);
    // happy-dom does no layout; give each row its own 30px slot inside a large container so dnd-kit can tell rows apart.
    const slots = screen.getAllByLabelText(/^Show /).map(input => input.closest('[data-slot="model-row"]'));
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const slot = slots.indexOf(this);
      return slot === -1 ? new DOMRect(0, 0, 300, 1000) : new DOMRect(0, slot * 30, 300, 30);
    });
    const handle = screen.getByRole('button', { name: 'Reorder a' });
    handle.focus();
    fireEvent.keyDown(handle, { key: ' ' });
    await tick();
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    await tick();
    fireEvent.keyDown(handle, { key: ' ' });
    await waitFor(() => {
      assert.deepStrictEqual(names(), ['Show b', 'Show a', 'Show c']);
    });
  });

  it('shows the filter only above 8 models and disables reorder while filtering', () => {
    mount(['a', 'b']);
    assert.isNull(screen.queryByLabelText('Filter models'));
    cleanup();
    mount(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'x9']);
    fireEvent.change(screen.getByLabelText('Filter models'), { target: { value: 'x9' } });
    assert.deepStrictEqual(names(), ['Show x9']);
    assert.strictEqual(screen.getByRole('button', { name: 'Reorder x9' }).tabIndex, -1);
    assert.isNotNull(screen.queryByText('Clear the filter to reorder.'));
  });
});

describe('orderAfterDrop', () => {
  const advertised = ['a', 'b', 'c', 'd'];

  it('moves the dragged id into the dropped-on row slot', () => {
    assert.deepStrictEqual(orderAfterDrop(advertised, [], advertised, 'a', 2), ['b', 'c', 'a', 'd']);
    assert.deepStrictEqual(orderAfterDrop(advertised, [], advertised, 'd', 0), ['d', 'a', 'b', 'c']);
  });

  it('indexes into the shown rows while Hidden models keep their slots', () => {
    assert.deepStrictEqual(orderAfterDrop(advertised, [], ['a', 'c', 'd'], 'a', 1), ['b', 'c', 'a', 'd']);
  });

  it('keeps unadvertised ids last and returns undefined when nothing moved', () => {
    assert.deepStrictEqual(orderAfterDrop(advertised, ['gone'], advertised, 'a', 1), ['b', 'a', 'c', 'd', 'gone']);
    assert.isUndefined(orderAfterDrop(advertised, [], advertised, 'a', 0));
    assert.isUndefined(orderAfterDrop(advertised, [], advertised, 'a', 9));
  });

  it.effect('Rescan models runs the rescan, disables the button while it runs, and clears afterwards', () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<boolean>();
      let runs = 0;
      rescan.run = () => {
        runs += 1;
        return Deferred.await(gate);
      };
      mount(['a', 'b']);
      fireEvent.click(screen.getByRole('button', { name: 'Rescan models' }));
      fireEvent.click(screen.getByRole('button', { name: 'Rescan' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'Rescanning…' }).disabled);
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Rescanning…' }));
      yield* Deferred.succeed(gate, true);
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isFalse(screen.getByRole<HTMLButtonElement>('button', { name: 'Rescan models' }).disabled);
        }),
      );
      assert.strictEqual(runs, 1);
    }),
  );

  it.effect(
    'shows an error that keeps the models when the rescan fails, and a clear message when the provider is down',
    () =>
      Effect.gen(function* () {
        rescan.run = () => Effect.fail(new Error('boom'));
        mount(['a', 'b']);
        fireEvent.click(screen.getByRole('button', { name: 'Rescan models' }));
        fireEvent.click(screen.getByRole('button', { name: 'Rescan' }));
        yield* Effect.promise(() =>
          waitFor(() => {
            assert.isNotNull(screen.queryByText('Could not rescan models. The previous models were kept.'));
          }),
        );
        assert.isNotNull(screen.queryByText('2 models · 0 hidden'));
        rescan.run = () => Effect.fail({ _tag: 'BackendNotConnected' });
        yield* Effect.promise(() =>
          waitFor(() => {
            assert.isNull(screen.queryByText('Rescan models?'));
          }),
        );
        fireEvent.click(screen.getByRole('button', { name: 'Rescan models' }));
        fireEvent.click(screen.getByRole('button', { name: 'Rescan' }));
        yield* Effect.promise(() =>
          waitFor(() => {
            assert.isNotNull(screen.queryByText('This provider is not running. Fix its status above, then rescan.'));
          }),
        );
      }),
  );

  it('Rescan models asks for consent first and runs nothing until it is confirmed', async () => {
    rescan.run = () => Effect.succeed('Rescanned');
    mount(['a', 'b']);
    fireEvent.click(screen.getByRole('button', { name: 'Rescan models' }));
    assert.isNotNull(screen.queryByText('Rescan models?'));
    assert.isNotNull(screen.queryByText(/may be\s+interrupted, and child sessions are ended/));
    assert.deepStrictEqual(rescan.args, []);

    fireEvent.click(screen.getByRole('button', { name: 'Rescan' }));
    assert.strictEqual(rescan.args.length, 1);
    await waitFor(() => {
      assert.isNull(screen.queryByText('Rescan models?'));
    });
  });

  it('Cancel in the consent dialog never runs the rescan', async () => {
    rescan.run = () => Effect.succeed('Rescanned');
    mount(['a', 'b'], {}, 2);
    fireEvent.click(screen.getByRole('button', { name: 'Rescan models' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      assert.isNull(screen.queryByText('Rescan models?'));
    });
    assert.deepStrictEqual(rescan.args, []);
  });

  it.effect('a failed provider restart shows an accurate error, not the generic one', () =>
    Effect.gen(function* () {
      rescan.run = () => Effect.fail({ _tag: 'RescanRestartFailed', reason: 'timed out' });
      mount(['a', 'b']);
      fireEvent.click(screen.getByRole('button', { name: 'Rescan models' }));
      fireEvent.click(screen.getByRole('button', { name: 'Rescan' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isNotNull(screen.queryByText(/failed to restart, so they are not applied yet/));
        }),
      );
      assert.isNull(screen.queryByText('Could not rescan models. The previous models were kept.'));
    }),
  );

  it('offers Rescan models from the empty state too', () => {
    mount(undefined);
    assert.isNotNull(screen.queryByRole('button', { name: 'Rescan models' }));
  });
});
