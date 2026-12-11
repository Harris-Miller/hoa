import { Effect } from 'effect';

import { CommandCatalogDocumentJsonString } from './CommandCatalogDocument.ts';
import type { CommandCatalogDocument } from './CommandCatalogDocument.ts';
import { readJsonFile, writeJsonFile } from './harnessFiles.ts';
import type { LaunchTarget } from './LaunchTarget.ts';
import { providerFilePath } from './providers.ts';

export const commandCatalogCachePath = Effect.fn('commandCatalogCachePath')(function* (launchTarget: LaunchTarget) {
  return yield* providerFilePath(launchTarget, 'command-catalog.json');
});

export const readCommandCatalogCache = Effect.fn('readCommandCatalogCache')(function* (launchTarget: LaunchTarget) {
  return yield* readJsonFile(yield* commandCatalogCachePath(launchTarget), CommandCatalogDocumentJsonString);
});

export const writeCommandCatalogCache = Effect.fn('writeCommandCatalogCache')(function* (
  launchTarget: LaunchTarget,
  document: CommandCatalogDocument,
) {
  yield* writeJsonFile(yield* commandCatalogCachePath(launchTarget), CommandCatalogDocumentJsonString, document);
});
