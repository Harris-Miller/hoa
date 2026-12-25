import { buildTarget, OS } from '@lib/context-services';
import type { BuildTarget } from '@lib/context-services';
import { Effect, Option, Redacted, Schema, Semaphore } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import type { PlatformError } from 'effect/PlatformError';
import { parseTree } from 'jsonc-parser';
import type { Node } from 'jsonc-parser';

import { defaultSettings, UserSettingsJsonString } from './UserSettings.ts';
import type { UserSettings } from './UserSettings.ts';

/** Directory name under the user home for Harness Orchestrating Agents state (production). */
export const HOA_HOME_DIRNAME = '.hoa' as const;
/** The development build's own home, so HOA Dev runs beside an installed HOA. */
export const HOA_DEV_HOME_DIRNAME = '.hoa-dev' as const;
export const HOA_HOME_DIRNAMES = [HOA_HOME_DIRNAME, HOA_DEV_HOME_DIRNAME] as const;

export const homeDirnameFor = (target: BuildTarget = buildTarget): (typeof HOA_HOME_DIRNAMES)[number] =>
  target === 'dev' ? HOA_DEV_HOME_DIRNAME : HOA_HOME_DIRNAME;

/** `~/.hoa` or `~/.hoa-dev`, for user-facing text. */
export const homeDisplayPath = (target: BuildTarget = buildTarget): string => `~/${homeDirnameFor(target)}`;

/** The profile's home under the OS home, ignoring `HOA_HOME`. */
export const resolveDefaultHome = Effect.fn('resolveDefaultHome')(function* (target: BuildTarget) {
  const os = yield* OS;
  const path = yield* Path;
  return path.join(os.homedir(), homeDirnameFor(target));
});

/**
 * The HOA home. `HOA_HOME` (host process env) replaces the whole directory, matching the Hub process's
 * `hubHome()`: how a test build isolates app state, Hub discovery and the database from the real home. Unset or empty
 * in every normal build.
 */
export const resolveHome = Effect.fn('resolveHome')(function* (target: BuildTarget = buildTarget) {
  const os = yield* OS;
  const override = os.env().HOA_HOME;
  if (override !== undefined && override !== '') {
    return override;
  }
  return yield* resolveDefaultHome(target);
});

export const ensureHome = Effect.fn('ensureHome')(function* () {
  const fs = yield* FileSystem;
  const home = yield* resolveHome();
  yield* fs.makeDirectory(home, { recursive: true });
  return home;
});

export const settingsPath = Effect.fn('settingsPath')(function* (target: BuildTarget = buildTarget) {
  const path = yield* Path;
  const home = yield* resolveHome(target);
  return path.join(home, 'settings.json');
});

export const readUserSettings = Effect.fn('readUserSettings')(function* (target: BuildTarget = buildTarget) {
  const fs = yield* FileSystem;
  const filePath = yield* settingsPath(target);
  const present = yield* fs.exists(filePath);
  if (!present) {
    return defaultSettings;
  }

  const content = yield* fs.readFileString(filePath);
  return yield* Schema.decodeEffect(UserSettingsJsonString)(content).pipe(
    Effect.catchTag('SchemaError', () => Effect.succeed(defaultSettings)),
  );
});

/** `settings.json` exists but cannot be decoded. Bootstrap must not treat this as "absent" and overwrite it. */
export class UserSettingsMalformed extends Schema.TaggedError<UserSettingsMalformed>()('UserSettingsMalformed', {
  message: Schema.String,
}) {}

/**
 * Like {@link readUserSettings}, but distinguishes the cases bootstrap cares about: a missing file is the empty
 * defaults, malformed content fails with {@link UserSettingsMalformed}, and read failures propagate as PlatformError.
 */
export const readUserSettingsStrict = Effect.fn('readUserSettingsStrict')(function* () {
  const fs = yield* FileSystem;
  const filePath = yield* settingsPath();
  if (!(yield* fs.exists(filePath))) {
    return defaultSettings;
  }
  const content = yield* fs.readFileString(filePath);
  return yield* Schema.decodeEffect(UserSettingsJsonString)(content).pipe(
    Effect.mapError(error => new UserSettingsMalformed({ message: error.message })),
  );
});

const RawUserSettingsJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

/** Read both the validated JSON object and its source, which can represent numbers outside JS precision. */
export const readRawUserSettings = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem;
  const file = yield* settingsPath();
  const source = yield* fs.readFile(file).pipe(
    Effect.flatMap(bytes =>
      Effect.try({
        try: () => new TextDecoder('utf-8', { fatal: true }).decode(bytes),
        catch: () => new UserSettingsMalformed({ message: 'Invalid settings encoding' }),
      }),
    ),
    Effect.catchTag('PlatformError', error =>
      error.reason._tag === 'NotFound' ? Effect.succeed('{}') : Effect.fail(error),
    ),
  );
  const document = yield* Schema.decodeUnknownEffect(RawUserSettingsJson)(source);
  return { document, source };
});

const asDocument = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));

const patchFields = <A>(
  fields: Map<string, A>,
  patch: object,
  replaceValue: (value: unknown) => A,
  patchObject: (key: string, patch: Record<string, unknown>) => A,
): Map<string, A> => {
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      fields.delete(key);
    } else {
      const nested = asDocument(value);
      fields.set(key, Option.isSome(nested) ? patchObject(key, nested.value) : replaceValue(value));
    }
  }
  return fields;
};

/** Apply the same field-level patch as the disk writer to the Hub's live settings. */
export const mergeUserSettingsPatch = (base: Record<string, unknown>, patch: object): Record<string, unknown> => {
  const fields = new Map(Object.entries(base));
  return Object.fromEntries(
    patchFields(
      fields,
      patch,
      value => value,
      (key, nested) =>
        mergeUserSettingsPatch(
          Option.getOrElse(asDocument(fields.get(key)), () => ({})),
          nested,
        ),
    ),
  );
};

const patchSource = (source: string, node: Node | undefined, patch: object): string => {
  const fields = new Map<string, Node>();
  if (node?.type === 'object') {
    for (const property of node.children ?? []) {
      const [key, value] = property.children ?? [];
      if (key !== undefined && value !== undefined) fields.set(String(key.value), value);
    }
  }

  const values = patchFields(
    new Map(Array.from(fields, ([key, value]) => [key, source.slice(value.offset, value.offset + value.length)])),
    patch,
    JSON.stringify,
    (key, nested) => patchSource(source, fields.get(key), nested),
  );
  return `{\n${Array.from(values, ([key, value]) => `  ${JSON.stringify(key)}: ${value}`).join(',\n')}\n}`;
};

/** Apply a validated patch while keeping untouched values in their original JSON representation. */
export const replaceRawUserSettings = Effect.fnUntraced(function* (
  source: string,
  patch: object,
  replace: (path: string, content: string) => Effect.Effect<void, PlatformError>,
) {
  const file = yield* settingsPath();
  const updated = yield* Effect.try({
    try: () => {
      const root = parseTree(source);
      if (root?.type !== 'object') throw new Error('Expected a settings object');
      return patchSource(source, root, patch);
    },
    catch: () => new UserSettingsMalformed({ message: 'Could not apply settings patch' }),
  });
  yield* ensureHome();
  yield* replace(file, `${updated}\n`);
});

export const writeUserSettings = Effect.fn('writeUserSettings')(function* (userSettings: UserSettings) {
  const fs = yield* FileSystem;
  yield* ensureHome();
  const filePath = yield* settingsPath();
  const encoded = yield* Schema.encodeEffect(UserSettingsJsonString)(userSettings);
  const withNewline = encoded.endsWith('\n') ? encoded : `${encoded}\n`;
  yield* fs.writeFileString(filePath, withNewline);
});

/**
 * The ordinary preferences a new development home copies from production. An allowlist: ports, the skipped extension
 * version, first-run state, the legacy `theme` and unknown keys never cross over.
 */
export const SEEDABLE_USER_SETTING_KEYS = [
  'alwaysHiddenGlobs',
  'appOrchestratedAgentsEnabled',
  'chatMarkdownRenderer',
  'chatWidth',
  'commandOverrides',
  'confirmSessionDelete',
  'darkTheme',
  'developerModeEnabled',
  'handoffModes',
  'hiddenCommands',
  'hiddenModels',
  'keepAwakeEnabled',
  'lightTheme',
  'matchVscodeTheme',
  'midTurnSend',
  'modelOrder',
  'nestHandoffTargets',
  'notificationSoundEnabled',
  'notificationsEnabled',
  'notifyOnlyWhenUnfocused',
  'paintedSlot',
  'providerEnabled',
  'showArchived',
  'workstreamsEnabled',
] as const satisfies readonly (keyof UserSettings)[];

type SeedOptions = { readonly target?: BuildTarget };

const seedLock = Semaphore.makeUnsafe(1);

/**
 * Once, on a development home with neither `settings.json` nor a database, copies production's ordinary preferences.
 * Writes the file even when there is nothing to copy, so it never runs again. Never fails: seeding cannot block startup.
 * Returns whether it wrote.
 */
export const seedDevUserSettingsIfNeeded = Effect.fn('seedDevUserSettingsIfNeeded')(
  function* (options: SeedOptions = {}) {
    const os = yield* OS;
    const override = os.env().HOA_HOME;
    // An isolated run never reads the real production home.
    const isolated = override !== undefined && override !== '';
    if ((options.target ?? buildTarget) !== 'dev' || isolated) {
      return false;
    }
    const fs = yield* FileSystem;
    const path = yield* Path;
    const devHome = yield* resolveHome('dev');
    const settingsFile = path.join(devHome, 'settings.json');
    if ((yield* fs.exists(settingsFile)) || (yield* fs.exists(path.join(devHome, 'hoa.sqlite')))) {
      return false;
    }
    const prodHome = yield* resolveDefaultHome('prod');
    const source: UserSettings = yield* fs.readFileString(path.join(prodHome, 'settings.json')).pipe(
      Effect.flatMap(Schema.decodeEffect(UserSettingsJsonString)),
      Effect.orElseSucceed(() => defaultSettings),
    );
    const seeded = Object.fromEntries(
      SEEDABLE_USER_SETTING_KEYS.flatMap(key => (source[key] === undefined ? [] : [[key, source[key]]])),
    );
    const encoded = yield* Schema.encodeEffect(UserSettingsJsonString)(seeded);
    yield* fs.makeDirectory(devHome, { recursive: true });
    yield* fs.writeFileString(settingsFile, `${encoded.trimEnd()}\n`);
    return true;
  },
  // Startup has several callers; unserialized they would race to write a fresh home's `settings.json`.
  (effect, _options?: SeedOptions) =>
    seedLock.withPermits(1)(
      effect.pipe(
        Effect.catch(error =>
          Effect.logWarning('Could not seed the development settings', Redacted.make(error)).pipe(Effect.as(false)),
        ),
      ),
    ),
);
