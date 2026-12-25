import { HANDOFF_MODES, KnownUserSettingsSchema, readRawUserSettings, replaceRawUserSettings } from '@lib/hoa-home';
import type { SettingsChangedFrame, SettingsPatch } from '@lib/orchestration/protocol';
import { Effect, Option, Schema, Semaphore } from 'effect';

const Document = Schema.Record(Schema.String, Schema.Unknown);
const decodeSettings = Schema.decodeUnknownEffect(KnownUserSettingsSchema);
const asDocument = Schema.decodeUnknownOption(Document);

const merge = (base: Record<string, unknown>, patch: object): Record<string, unknown> => {
  const next = new Map(Object.entries(base));
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      next.delete(key);
    } else {
      const nested = asDocument(value);
      next.set(
        key,
        Option.isSome(nested)
          ? merge(
              Option.getOrElse(asDocument(next.get(key)), () => ({})),
              nested.value,
            )
          : value,
      );
    }
  }
  return Object.fromEntries(next);
};

const resetPatch = (document: Record<string, unknown>): Record<string, unknown> => {
  const preferences = Object.keys(KnownUserSettingsSchema.fields).filter(
    key => key !== 'providerEnabled' && key !== 'handoffModes' && Object.hasOwn(document, key),
  );
  const patch: Record<string, unknown> = Object.fromEntries(preferences.map(key => [key, null]));
  const handoff = Option.getOrUndefined(asDocument(document.handoffModes));
  if (handoff !== undefined) {
    const modes = Object.fromEntries(
      HANDOFF_MODES.flatMap(mode => {
        const overrides = Option.getOrUndefined(asDocument(handoff[mode]));
        if (overrides === undefined) return [];
        const edit = { seedText: null, sourceGuidance: null };
        return [[mode, Object.keys(merge(overrides, edit)).length === 0 ? null : edit]];
      }),
    );
    patch.handoffModes = Object.keys(merge(handoff, modes)).length === 0 ? null : modes;
  }
  return patch;
};

type PreferencePatch = { readonly providerEnabled: Readonly<Record<string, boolean>> };
type WriteResult = 'ok' | 'save-failed' | 'stale-socket';

export const makeHubSettings = Effect.fnUntraced(function* (replace: Parameters<typeof replaceRawUserSettings>[2]) {
  const read = readRawUserSettings();
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof replaceRawUserSettings>>>();
  const load = read.pipe(
    Effect.flatMap(raw => decodeSettings(raw.document)),
    Effect.withTracerEnabled(false),
  );
  let snapshot: SettingsChangedFrame = {
    revision: 0,
    settings: {},
    type: 'settingsChanged',
  };
  const lock = Semaphore.makeUnsafe(1);
  const listeners = new Set<(snapshot: SettingsChangedFrame) => void>();

  return {
    current: () => snapshot.settings,
    load: load.pipe(
      Effect.tap(settings =>
        Effect.sync(() => {
          snapshot = { ...snapshot, settings };
          for (const listener of listeners) listener(snapshot);
        }),
      ),
      Effect.provide(services),
    ),
    subscribe: (listener: (snapshot: SettingsChangedFrame) => void) => {
      listeners.add(listener);
      listener(snapshot);
      return () => {
        listeners.delete(listener);
      };
    },
    patch: (
      edit: SettingsPatch | PreferencePatch | 'resetPreferences',
      isCurrent: () => boolean,
    ): Effect.Effect<WriteResult> =>
      lock.withPermit(
        Effect.gen(function* () {
          if (!isCurrent()) return 'stale-socket' as const;
          const next = yield* Effect.gen(function* () {
            const { document, source } = yield* read;
            yield* decodeSettings(document);
            const patch = edit === 'resetPreferences' ? resetPatch(document) : edit;
            yield* decodeSettings(merge(document, patch));
            const livePatch = edit === 'resetPreferences' ? resetPatch(snapshot.settings) : patch;
            const settings = yield* decodeSettings(merge(snapshot.settings, livePatch));
            return { patch, settings, source };
          }).pipe(
            Effect.mapError(error => (error._tag === 'PlatformError' ? ('read' as const) : ('malformed' as const))),
          );
          yield* replaceRawUserSettings(next.source, next.patch, replace).pipe(Effect.mapError(() => 'write' as const));
          const { settings } = next;
          snapshot = { revision: snapshot.revision + 1, settings, type: 'settingsChanged' };
          for (const listener of listeners) listener(snapshot);
          return 'ok' as const;
        }).pipe(
          Effect.provide(services),
          Effect.catch(category =>
            Effect.logWarning(`Could not save User settings (${category})`).pipe(Effect.as('save-failed' as const)),
          ),
          Effect.withTracerEnabled(false),
          Effect.uninterruptible,
        ),
      ),
  };
});

export type HubSettings = Effect.Success<ReturnType<typeof makeHubSettings>>;
