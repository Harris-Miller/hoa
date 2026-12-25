import { KnownUserSettingsSchema, readRawUserSettings, replaceRawUserSettings } from '@lib/hoa-home';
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

type PreferencePatch = { readonly providerEnabled: Readonly<Record<string, boolean>> };
type WriteResult = 'ok' | 'save-failed' | 'stale-socket';

export const makeHubSettings = Effect.fnUntraced(function* (replace: Parameters<typeof replaceRawUserSettings>[2]) {
  const read = readRawUserSettings();
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof replaceRawUserSettings>>>();
  let snapshot: SettingsChangedFrame = {
    revision: 0,
    settings: yield* read.pipe(
      Effect.flatMap(raw => decodeSettings(raw.document)),
      Effect.catch(() => Effect.logWarning('Could not load User settings').pipe(Effect.as({}))),
      Effect.withTracerEnabled(false),
    ),
    type: 'settingsChanged',
  };
  const lock = Semaphore.makeUnsafe(1);
  const listeners = new Set<(snapshot: SettingsChangedFrame) => void>();

  return {
    current: () => snapshot.settings,
    subscribe: (listener: (snapshot: SettingsChangedFrame) => void) => {
      listeners.add(listener);
      listener(snapshot);
      return () => {
        listeners.delete(listener);
      };
    },
    patch: (patch: SettingsPatch | PreferencePatch, isCurrent: () => boolean): Effect.Effect<WriteResult> =>
      lock.withPermit(
        Effect.gen(function* () {
          if (!isCurrent()) return 'stale-socket' as const;
          const next = yield* Effect.gen(function* () {
            const { document, source } = yield* read;
            yield* decodeSettings(document);
            yield* decodeSettings(merge(document, patch));
            const settings = yield* decodeSettings(merge(snapshot.settings, patch));
            return { settings, source };
          }).pipe(
            Effect.mapError(error => (error._tag === 'PlatformError' ? ('read' as const) : ('malformed' as const))),
          );
          yield* replaceRawUserSettings(next.source, patch, replace).pipe(Effect.mapError(() => 'write' as const));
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
