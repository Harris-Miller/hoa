import { OS } from '@lib/context-services';
import { Effect, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';

import { defaultSettings, UserSettingsJsonString } from './UserSettings.ts';
import type { UserSettings } from './UserSettings.ts';

/** Directory name under the user home for Harness Orchestrating Agents state. */
export const HOA_HOME_DIRNAME = '.hoa' as const;

/**
 * The HOA home. `HOA_HOME` (host process env) replaces the whole `~/.hoa` directory, matching the Hub process's
 * `hubHome()`: how a test build isolates app state, Hub discovery and the database from the real home. Unset or empty
 * in every normal build.
 */
export const resolveHome = Effect.fn('resolveHome')(function* () {
  const os = yield* OS;
  const path = yield* Path;
  const override = os.env().HOA_HOME;
  if (override !== undefined && override !== '') {
    return override;
  }
  return path.join(os.homedir(), HOA_HOME_DIRNAME);
});

export const ensureHome = Effect.fn('ensureHome')(function* () {
  const fs = yield* FileSystem;
  const home = yield* resolveHome();
  yield* fs.makeDirectory(home, { recursive: true });
  return home;
});

export const settingsPath = Effect.fn('settingsPath')(function* () {
  const path = yield* Path;
  const home = yield* resolveHome();
  return path.join(home, 'settings.json');
});

export const readUserSettings = Effect.fn('readUserSettings')(function* () {
  const fs = yield* FileSystem;
  const filePath = yield* settingsPath();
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

export const writeUserSettings = Effect.fn('writeUserSettings')(function* (userSettings: UserSettings) {
  const fs = yield* FileSystem;
  yield* ensureHome();
  const filePath = yield* settingsPath();
  const encoded = yield* Schema.encodeEffect(UserSettingsJsonString)(userSettings);
  const withNewline = encoded.endsWith('\n') ? encoded : `${encoded}\n`;
  yield* fs.writeFileString(filePath, withNewline);
});
