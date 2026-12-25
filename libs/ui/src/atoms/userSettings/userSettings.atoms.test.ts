import { assert, describe, it } from '@effect/vitest';
import { defaultSettings, readUserSettings } from '@lib/hoa-home';
import type { UserSettings } from '@lib/hoa-home';
import type { SettingsPatch } from '@lib/orchestration/protocol';
import { Deferred, Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import * as PlatformError from 'effect/PlatformError';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import type { Atom } from 'effect/reactivity';

import { makeRecordingAnalytics, summarize } from '../../analytics/recordingAnalytics.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { hubControlAtom } from '../../host/hubControl.ts';
import { showArchivedAtom } from '../backendState.atoms.ts';
import { mockHostLayer } from '../mockHostLayer.testing.ts';
import { createUserSettingsAtoms, unwrapUserSettings } from './userSettings.atoms.ts';
import { userSettingsDocumentAtom } from './userSettingsDocument.atoms.ts';

const HOMEDIR = '/home/operator';
const HOME = `${HOMEDIR}/.hoa`;
const SETTINGS = `${HOME}/settings.json`;

type FsEntry = { readonly content: string; readonly kind: 'file' } | { readonly kind: 'dir' };

const notFound = (method: string, path: string) =>
  PlatformError.systemError({
    _tag: 'NotFound',
    description: 'No such file or directory',
    method,
    module: 'FileSystem',
    pathOrDescriptor: path,
  });

const mapFsLayer = (
  store: Map<string, FsEntry>,
  overrides: Partial<{
    readFileString: (path: string) => Effect.Effect<string, PlatformError.PlatformError>;
    writeFileString: (path: string, data: string) => Effect.Effect<void, PlatformError.PlatformError>;
  }> = {},
) =>
  layerNoop({
    exists: path => Effect.succeed(store.has(path)),
    makeDirectory: path =>
      Effect.sync(() => {
        store.set(path, { kind: 'dir' });
      }),
    readFileString:
      overrides.readFileString ??
      (path => {
        const entry = store.get(path);
        if (entry?.kind === 'file') {
          return Effect.succeed(entry.content);
        }
        return Effect.fail(notFound('readFileString', path));
      }),
    writeFileString:
      overrides.writeFileString ??
      ((path, data) =>
        Effect.sync(() => {
          store.set(path, { content: data, kind: 'file' });
        })),
  });

const hostLayer = (store: Map<string, FsEntry>, overrides?: Parameters<typeof mapFsLayer>[1]) =>
  Layer.merge(mockHostLayer, mapFsLayer(store, overrides));

const awaitSettled = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
): Effect.Effect<AsyncResult.AsyncResult<A, E>> =>
  Effect.callback(resume => {
    const handle = { unsub: undefined as (() => void) | undefined };
    handle.unsub = registry.subscribe(
      atom,
      result => {
        if ((AsyncResult.isSuccess(result) || AsyncResult.isFailure(result)) && !result.waiting) {
          handle.unsub?.();
          resume(Effect.succeed(result));
        }
      },
      { immediate: true },
    );
  });

describe('Hub theme settings', () => {
  for (const initial of [{}, { theme: 'mocha' }]) {
    it.effect(`writes independent theme edits against ${initial.theme ?? 'fresh settings'}`, () =>
      Effect.gen(function* () {
        const registry = AtomRegistry.make();
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            registry.dispose();
          }),
        );
        const { atomRuntime } = createHostRuntime(mockHostLayer);
        const { darkThemeAtom, lightThemeAtom, paintedSlotAtom, userSettingsAtom } = createUserSettingsAtoms(
          atomRuntime,
          'hub',
        );
        const edits: SettingsPatch[] = [];
        const firstSent = Deferred.makeUnsafe<undefined>();
        const releaseFirst = Deferred.makeUnsafe<undefined>();
        const allSent = Deferred.makeUnsafe<undefined>();
        registry.set(userSettingsDocumentAtom, AsyncResult.success(initial));
        registry.set(hubControlAtom, {
          command: () => Effect.succeed(undefined),
          instance: Symbol('Hub'),
          patchSettings: patch =>
            Effect.gen(function* () {
              if (patch === 'resetPreferences') return assert.fail('Unexpected reset');
              edits.push(patch);
              if (edits.length === 1) {
                yield* Deferred.succeed(firstSent, undefined);
                yield* Deferred.await(releaseFirst);
              }
              if (edits.length === 3) yield* Deferred.succeed(allSent, undefined);
              return { requestId: 'theme', status: 'ok', type: 'patchSettingsResult' } as const;
            }),
          select: () => Effect.void,
          subscribe: () => Effect.void,
          unsubscribe: () => Effect.void,
        });
        registry.mount(userSettingsAtom);
        if (initial.theme !== undefined) {
          assert.strictEqual(registry.get(darkThemeAtom), initial.theme);
          assert.strictEqual(registry.get(paintedSlotAtom), 'dark');
        }
        registry.set(lightThemeAtom, 'latte');
        yield* Deferred.await(firstSent);
        registry.set(darkThemeAtom, 'default-dark');
        registry.set(paintedSlotAtom, 'light');
        assert.deepStrictEqual(edits, [{ lightTheme: 'latte' }]);
        yield* Deferred.succeed(releaseFirst, undefined);
        yield* Deferred.await(allSent);
        assert.deepStrictEqual(edits, [
          { lightTheme: 'latte' },
          { darkTheme: 'default-dark' },
          { paintedSlot: 'light' },
        ]);
      }).pipe(Effect.scoped),
    );
  }
});

describe('showArchivedSettingAtom', () => {
  it.effect('toggling patches User settings, and Show archived follows the document', () =>
    Effect.gen(function* () {
      const store = new Map<string, FsEntry>();
      const { atomRuntime } = createHostRuntime(hostLayer(store));
      const { showArchivedSettingAtom, userSettingsAtom } = createUserSettingsAtoms(atomRuntime);
      const registry = AtomRegistry.make();
      registry.mount(userSettingsAtom);
      yield* awaitSettled(registry, userSettingsAtom);

      assert.isFalse(registry.get(showArchivedSettingAtom));
      registry.set(showArchivedSettingAtom, true);
      assert.isTrue(registry.get(showArchivedAtom));
      assert.isTrue(registry.get(showArchivedSettingAtom));
      assert.isTrue(unwrapUserSettings(registry.get(userSettingsAtom)).showArchived);
      registry.dispose();
    }),
  );

  it.effect('follows any User settings change: a whole-document write and a re-read of settings.json', () =>
    Effect.gen(function* () {
      const store = new Map<string, FsEntry>();
      const { atomRuntime } = createHostRuntime(hostLayer(store));
      const { userSettingsAtom } = createUserSettingsAtoms(atomRuntime);
      const registry = AtomRegistry.make();
      registry.mount(userSettingsAtom);
      yield* awaitSettled(registry, userSettingsAtom);

      registry.set(userSettingsAtom, { showArchived: true });
      assert.isTrue(registry.get(showArchivedAtom));

      store.set(SETTINGS, { content: '{"showArchived":false}', kind: 'file' });
      registry.refresh(userSettingsAtom);
      yield* awaitSettled(registry, userSettingsAtom);
      assert.isFalse(registry.get(showArchivedAtom));
      registry.dispose();
    }),
  );
});

describe('userSettingsAtom', () => {
  it.effect('subscribe loads Initial then Success defaults when settings file missing', () =>
    Effect.gen(function* () {
      const store = new Map<string, FsEntry>();
      const { atomRuntime } = createHostRuntime(hostLayer(store));
      const { userSettingsAtom } = createUserSettingsAtoms(atomRuntime);
      const registry = AtomRegistry.make();
      registry.mount(userSettingsAtom);

      const result = yield* awaitSettled(registry, userSettingsAtom);
      assert.ok(AsyncResult.isSuccess(result));
      assert.deepStrictEqual(result.value, defaultSettings);
      registry.dispose();
    }),
  );

  it.effect('set updates memory Success, persists, and read-back matches', () =>
    Effect.gen(function* () {
      const store = new Map<string, FsEntry>();
      const { atomRuntime } = createHostRuntime(hostLayer(store));
      const { persistUserSettingsAtomFn, userSettingsAtom } = createUserSettingsAtoms(atomRuntime);
      const registry = AtomRegistry.make();
      registry.mount(userSettingsAtom);
      yield* awaitSettled(registry, userSettingsAtom);

      const next: UserSettings = { confirmSessionDelete: false, theme: 'dark' };
      registry.set(userSettingsAtom, next);
      const memory = registry.get(userSettingsAtom);
      assert.ok(AsyncResult.isSuccess(memory));
      assert.deepStrictEqual(memory.value, next);

      registry.mount(persistUserSettingsAtomFn);
      const persisted = yield* awaitSettled(registry, persistUserSettingsAtomFn);
      assert.ok(AsyncResult.isSuccess(persisted));

      const disk = yield* readUserSettings().pipe(Effect.provide(hostLayer(store)));
      assert.deepStrictEqual(disk, next);
      registry.dispose();
    }),
  );

  it.effect('restore via set(defaultSettings) clears prefs on disk', () =>
    Effect.gen(function* () {
      const store = new Map<string, FsEntry>();
      const { atomRuntime } = createHostRuntime(hostLayer(store));
      const { persistUserSettingsAtomFn, userSettingsAtom } = createUserSettingsAtoms(atomRuntime);
      const registry = AtomRegistry.make();
      registry.mount(userSettingsAtom);
      yield* awaitSettled(registry, userSettingsAtom);

      registry.set(userSettingsAtom, { theme: 'dark' });
      registry.mount(persistUserSettingsAtomFn);
      yield* awaitSettled(registry, persistUserSettingsAtomFn);

      registry.set(userSettingsAtom, defaultSettings);
      yield* awaitSettled(registry, persistUserSettingsAtomFn);

      const disk = yield* readUserSettings().pipe(Effect.provide(hostLayer(store)));
      assert.deepStrictEqual(disk, defaultSettings);
      assert.deepStrictEqual(AsyncResult.getOrThrow(registry.get(userSettingsAtom)), defaultSettings);
      registry.dispose();
    }),
  );

  it.effect('load Failure is honest; doc helper still yields editable base', () =>
    Effect.gen(function* () {
      const store = new Map<string, FsEntry>([[SETTINGS, { content: '{"theme":"dark"}', kind: 'file' }]]);
      const { atomRuntime } = createHostRuntime(
        hostLayer(store, {
          readFileString: path =>
            path === SETTINGS
              ? Effect.fail(
                  PlatformError.systemError({
                    _tag: 'PermissionDenied',
                    description: 'denied',
                    method: 'readFileString',
                    module: 'FileSystem',
                    pathOrDescriptor: path,
                  }),
                )
              : Effect.fail(notFound('readFileString', path)),
        }),
      );
      const { userSettingsAtom } = createUserSettingsAtoms(atomRuntime);
      const registry = AtomRegistry.make();
      registry.mount(userSettingsAtom);

      const result = yield* awaitSettled(registry, userSettingsAtom);
      assert.ok(AsyncResult.isFailure(result));
      assert.deepStrictEqual(unwrapUserSettings(result), defaultSettings);
      registry.dispose();
    }),
  );

  it.effect('write Failure leaves persist fn Failure and memory Success(next)', () =>
    Effect.gen(function* () {
      const store = new Map<string, FsEntry>();
      const { atomRuntime } = createHostRuntime(
        hostLayer(store, {
          writeFileString: () =>
            Effect.fail(
              PlatformError.systemError({
                _tag: 'PermissionDenied',
                description: 'denied',
                method: 'writeFileString',
                module: 'FileSystem',
                pathOrDescriptor: SETTINGS,
              }),
            ),
        }),
      );
      const { persistUserSettingsAtomFn, userSettingsAtom } = createUserSettingsAtoms(atomRuntime);
      const registry = AtomRegistry.make();
      registry.mount(userSettingsAtom);
      yield* awaitSettled(registry, userSettingsAtom);

      const next: UserSettings = { theme: 'dark' };
      registry.set(userSettingsAtom, next);
      assert.ok(AsyncResult.isSuccess(registry.get(userSettingsAtom)));
      assert.deepStrictEqual(AsyncResult.getOrThrow(registry.get(userSettingsAtom)), next);

      registry.mount(persistUserSettingsAtomFn);
      const persisted = yield* awaitSettled(registry, persistUserSettingsAtomFn);
      assert.ok(AsyncResult.isFailure(persisted));
      assert.ok(AsyncResult.isSuccess(registry.get(userSettingsAtom)));
      assert.deepStrictEqual(AsyncResult.getOrThrow(registry.get(userSettingsAtom)), next);
      registry.dispose();
    }),
  );

  it.effect('post-write settings Success reflects next value', () =>
    Effect.gen(function* () {
      const store = new Map<string, FsEntry>();
      const { atomRuntime } = createHostRuntime(hostLayer(store));
      const { persistUserSettingsAtomFn, userSettingsAtom } = createUserSettingsAtoms(atomRuntime);
      const registry = AtomRegistry.make();
      registry.mount(userSettingsAtom);
      yield* awaitSettled(registry, userSettingsAtom);

      const next: UserSettings = {
        theme: 'dark',
      };
      registry.set(userSettingsAtom, next);
      registry.mount(persistUserSettingsAtomFn);
      yield* awaitSettled(registry, persistUserSettingsAtomFn);

      const settings = AsyncResult.getOrThrow(registry.get(userSettingsAtom));
      assert.strictEqual(settings.theme, 'dark');
      registry.dispose();
    }),
  );

  it.effect('alwaysHiddenGlobsAtom round-trips normalized globs; unset reads as []', () =>
    Effect.gen(function* () {
      const store = new Map<string, FsEntry>();
      const { atomRuntime } = createHostRuntime(hostLayer(store));
      const { alwaysHiddenGlobsAtom, persistUserSettingsAtomFn, userSettingsAtom } =
        createUserSettingsAtoms(atomRuntime);
      const registry = AtomRegistry.make();
      registry.mount(userSettingsAtom);
      yield* awaitSettled(registry, userSettingsAtom);

      assert.deepStrictEqual(registry.get(alwaysHiddenGlobsAtom), []);

      registry.set(alwaysHiddenGlobsAtom, [' node_modules ', '', 'dist', 'node_modules']);
      assert.deepStrictEqual(registry.get(alwaysHiddenGlobsAtom), ['node_modules', 'dist']);

      registry.mount(persistUserSettingsAtomFn);
      yield* awaitSettled(registry, persistUserSettingsAtomFn);
      const disk = yield* readUserSettings().pipe(Effect.provide(hostLayer(store)));
      assert.deepStrictEqual(disk.alwaysHiddenGlobs, ['node_modules', 'dist']);

      registry.set(alwaysHiddenGlobsAtom, ['  ', '']);
      assert.deepStrictEqual(registry.get(alwaysHiddenGlobsAtom), []);
      yield* awaitSettled(registry, persistUserSettingsAtomFn);
      const cleared = yield* readUserSettings().pipe(Effect.provide(hostLayer(store)));
      assert.strictEqual(cleared.alwaysHiddenGlobs, undefined);
      registry.dispose();
    }),
  );
});

describe('Handoff mode analytics', () => {
  /** Seeds a customized Continue mode, runs `act` against the atoms, and returns what was recorded. */
  const run = (
    act: (
      atoms: ReturnType<typeof createUserSettingsAtoms>,
      registry: AtomRegistry.AtomRegistry,
    ) => Effect.Effect<AsyncResult.AsyncResult<unknown, unknown>>,
    overrides?: Parameters<typeof mapFsLayer>[1],
  ) =>
    Effect.gen(function* () {
      const recording = makeRecordingAnalytics();
      const store = new Map<string, FsEntry>();
      const { atomRuntime } = createHostRuntime(Layer.merge(hostLayer(store, overrides), recording.layer));
      const atoms = createUserSettingsAtoms(atomRuntime);
      const registry = AtomRegistry.make();
      registry.mount(atoms.userSettingsAtom);
      yield* awaitSettled(registry, atoms.userSettingsAtom);
      registry.set(
        userSettingsDocumentAtom,
        AsyncResult.success({ handoffModes: { continue: { seedText: 'Mine.' } } }),
      );
      const result = yield* act(atoms, registry);
      registry.dispose();
      return { events: summarize(recording.events), result, store };
    });
  const failWrite = {
    writeFileString: (path: string) =>
      Effect.fail(
        PlatformError.systemError({
          _tag: 'PermissionDenied',
          description: 'denied',
          method: 'writeFileString',
          module: 'FileSystem',
          pathOrDescriptor: path,
        }),
      ),
  };
  const reset = (atoms: ReturnType<typeof createUserSettingsAtoms>, registry: AtomRegistry.AtomRegistry) => {
    registry.mount(atoms.resetHandoffModeAtomFn);
    registry.set(atoms.resetHandoffModeAtomFn, 'continue');
    return awaitSettled(registry, atoms.resetHandoffModeAtomFn);
  };
  const edit = (atoms: ReturnType<typeof createUserSettingsAtoms>, registry: AtomRegistry.AtomRegistry) => {
    registry.mount(atoms.editHandoffModeAtomFn);
    registry.set(atoms.editHandoffModeAtomFn, { field: 'seed_text', mode: 'continue' });
    return awaitSettled(registry, atoms.editHandoffModeAtomFn);
  };

  const nest = (atoms: ReturnType<typeof createUserSettingsAtoms>, registry: AtomRegistry.AtomRegistry) => {
    registry.mount(atoms.setNestHandoffTargetsAtomFn);
    registry.set(atoms.setNestHandoffTargetsAtomFn, false);
    return awaitSettled(registry, atoms.setNestHandoffTargetsAtomFn);
  };

  const setRenderer = (atoms: ReturnType<typeof createUserSettingsAtoms>, registry: AtomRegistry.AtomRegistry) => {
    registry.mount(atoms.setChatMarkdownRendererAtomFn);
    registry.set(atoms.setChatMarkdownRendererAtomFn, 'tanstack');
    return awaitSettled(registry, atoms.setChatMarkdownRendererAtomFn);
  };

  it.effect('choosing the TanStack renderer persists it, switches the live atom, and records the event', () =>
    Effect.gen(function* () {
      const { events, result, store } = yield* run(setRenderer);
      assert.ok(AsyncResult.isSuccess(result));
      assert.deepStrictEqual(events, [
        { name: 'chat_markdown_renderer_changed', properties: { renderer: 'tanstack' } },
      ]);
      const saved = store.get(SETTINGS);
      assert.strictEqual(saved?.kind, 'file');
      assert.strictEqual(
        saved?.kind === 'file' ? (JSON.parse(saved.content) as UserSettings).chatMarkdownRenderer : undefined,
        'tanstack',
      );
    }),
  );

  it.effect('choosing the TanStack renderer records nothing when persistence fails', () =>
    Effect.gen(function* () {
      const { events, result } = yield* run(setRenderer, failWrite);
      assert.ok(AsyncResult.isFailure(result));
      assert.deepStrictEqual(events, []);
    }),
  );

  it.effect('restoring the default renderer persists it and records the event', () =>
    Effect.gen(function* () {
      const { events, result, store } = yield* run((atoms, registry) => {
        registry.set(userSettingsDocumentAtom, AsyncResult.success({ chatMarkdownRenderer: 'tanstack' }));
        registry.mount(atoms.setChatMarkdownRendererAtomFn);
        registry.set(atoms.setChatMarkdownRendererAtomFn, 'default');
        return awaitSettled(registry, atoms.setChatMarkdownRendererAtomFn);
      });
      assert.ok(AsyncResult.isSuccess(result));
      assert.deepStrictEqual(events, [{ name: 'chat_markdown_renderer_changed', properties: { renderer: 'default' } }]);
      const saved = store.get(SETTINGS);
      assert.strictEqual(
        saved?.kind === 'file' ? (JSON.parse(saved.content) as UserSettings).chatMarkdownRenderer : 'missing',
        'default',
      );
    }),
  );

  const hideCommands = (atoms: ReturnType<typeof createUserSettingsAtoms>, registry: AtomRegistry.AtomRegistry) => {
    registry.mount(atoms.setCommandVisibilityPrefsAtomFn);
    registry.set(atoms.setCommandVisibilityPrefsAtomFn, {
      count: 1,
      prefs: { hidden: ['caveman'], overrides: {} },
      scope: 'all',
      state: 'hidden',
    });
    return awaitSettled(registry, atoms.setCommandVisibilityPrefsAtomFn);
  };

  it.effect('hiding commands records command_visibility_changed once persisted', () =>
    Effect.gen(function* () {
      const { events, result } = yield* run(hideCommands);
      assert.ok(AsyncResult.isSuccess(result));
      assert.deepStrictEqual(events, [
        { name: 'command_visibility_changed', properties: { count: 1, scope: 'all', state: 'hidden' } },
      ]);
    }),
  );

  it.effect('hiding commands records nothing when persistence fails', () =>
    Effect.gen(function* () {
      const { events, result } = yield* run(hideCommands, failWrite);
      assert.ok(AsyncResult.isFailure(result));
      assert.deepStrictEqual(events, []);
    }),
  );

  it.effect('changing Nest Handoff targets records handoff_nesting_changed once persisted', () =>
    Effect.gen(function* () {
      const { events, result } = yield* run(nest);
      assert.ok(AsyncResult.isSuccess(result));
      assert.deepStrictEqual(events, [{ name: 'handoff_nesting_changed', properties: { enabled: false } }]);
    }),
  );

  it.effect('changing Nest Handoff targets records nothing when persistence fails', () =>
    Effect.gen(function* () {
      const { events, result } = yield* run(nest, failWrite);
      assert.ok(AsyncResult.isFailure(result));
      assert.deepStrictEqual(events, []);
    }),
  );

  it.effect('reset records handoff_mode_reset once settings are persisted', () =>
    Effect.gen(function* () {
      const { events, result, store } = yield* run(reset);
      assert.ok(AsyncResult.isSuccess(result));
      assert.deepStrictEqual(events, [{ name: 'handoff_mode_reset', properties: { mode: 'continue' } }]);
      assert.notInclude(JSON.stringify([...store.values()]), 'Mine.');
    }),
  );

  it.effect('reset records nothing when persisting fails, and the failure reaches the persist toast atom', () =>
    Effect.gen(function* () {
      let toast: AsyncResult.AsyncResult<unknown, unknown> | undefined;
      const { events, result } = yield* run((atoms, registry) => {
        registry.mount(atoms.persistUserSettingsAtomFn);
        return reset(atoms, registry).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              toast = registry.get(atoms.persistUserSettingsAtomFn);
            }),
          ),
        );
      }, failWrite);
      assert.ok(AsyncResult.isFailure(result));
      assert.ok(toast !== undefined && AsyncResult.isFailure(toast));
      assert.deepStrictEqual(events, []);
    }),
  );

  it.effect('edit failure also reaches the persist toast atom', () =>
    Effect.gen(function* () {
      let toast: AsyncResult.AsyncResult<unknown, unknown> | undefined;
      yield* run((atoms, registry) => {
        registry.mount(atoms.persistUserSettingsAtomFn);
        return edit(atoms, registry).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              toast = registry.get(atoms.persistUserSettingsAtomFn);
            }),
          ),
        );
      }, failWrite);
      assert.ok(toast !== undefined && AsyncResult.isFailure(toast));
    }),
  );

  it.live('overlapping writes never run concurrently, and a slow older write cannot overwrite a later reset', () =>
    Effect.gen(function* () {
      let active = 0;
      let maxActive = 0;
      let disk = '';
      yield* run(
        (atoms, registry) =>
          Effect.gen(function* () {
            registry.mount(atoms.persistUserSettingsAtomFn);
            // An older per-keystroke write is in flight (slow) when the reset lands.
            registry.set(atoms.persistUserSettingsAtomFn, { handoffModes: { continue: { seedText: 'Mine.' } } });
            yield* Effect.sleep('5 millis');
            return yield* reset(atoms, registry);
          }),
        {
          writeFileString: (_path, data) =>
            Effect.gen(function* () {
              active += 1;
              maxActive = Math.max(maxActive, active);
              yield* Effect.sleep(data.includes('Mine.') ? '40 millis' : '1 millis');
              disk = data;
              active -= 1;
            }),
        },
      );
      assert.strictEqual(maxActive, 1);
      assert.notInclude(disk, 'Mine.');
    }),
  );

  it.effect('edit records handoff_mode_edited (mode and field only) once persisted', () =>
    Effect.gen(function* () {
      const { events, result, store } = yield* run(edit);
      assert.ok(AsyncResult.isSuccess(result));
      assert.deepStrictEqual(events, [
        { name: 'handoff_mode_edited', properties: { field: 'seed_text', mode: 'continue' } },
      ]);
      assert.include(JSON.stringify([...store.values()]), 'Mine.');
    }),
  );

  it.effect('edit records nothing when persisting fails', () =>
    Effect.gen(function* () {
      const { events, result } = yield* run(edit, failWrite);
      assert.ok(AsyncResult.isFailure(result));
      assert.deepStrictEqual(events, []);
    }),
  );
});
