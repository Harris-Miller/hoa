import { randomBytes } from 'node:crypto';

import { Effect, Option, Schema } from 'effect';
import type { Duration } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';

import type { LegacyImport } from './database/firstStart.ts';
import { startDatabase } from './database/startup.ts';
import { startHub } from './hub.ts';
import { databaseIdentity, Discovery, discoveryFilename, PROTOCOL_VERSION } from './protocol.ts';
/**
 * What the hub process does around {@link startHub}: bind (the single-instance lock: a second hub fails with
 * EADDRINUSE), publish the owner-only discovery file, then exit once idle. The file is removed on the way out only if it
 * is still this process's, so a successor hub's file survives.
 */
import { HUB_PORT } from './telemetryKeys.ts';

export type HubProcessOptions = {
  /** The database file name (no directory) inside `home`: `hoa.sqlite`, or a branch database's name. */
  readonly databaseFile: string;
  /** HOA home directory (`~/.hoa`) the discovery file and the database go in. */
  readonly home: string;
  /** Reads the legacy JSON documents on a first start (throwaway, #594). */
  readonly legacyImport: LegacyImport;
  readonly buildTarget?: 'dev' | 'prod';
  readonly idleGrace: Duration.Input;
  readonly port: number;
};

export const runHubProcess = Effect.fn('runHubProcess')(function* (options: HubProcessOptions) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const secret = randomBytes(32).toString('base64url');
  const identity = databaseIdentity(options.databaseFile);
  const services = yield* Effect.context<FileSystem | Path>();
  const hub = yield* startHub({
    database: startDatabase({
      databaseFile: options.databaseFile,
      home: options.home,
      legacyImport: options.legacyImport,
    }).pipe(Effect.provideContext(services)),
    databaseIdentity: identity,
    home: options.home,
    idleGrace: options.idleGrace,
    port: options.port,
    secret,
  });

  const discoveryPath = path.join(options.home, discoveryFilename(options.buildTarget ?? 'prod', options.databaseFile));
  const discovery: Discovery = {
    databaseIdentity: identity,
    pid: process.pid,
    port: hub.port,
    protocolVersion: PROTOCOL_VERSION,
    secret,
  };
  yield* fs.makeDirectory(options.home, { recursive: true });
  // Write-then-rename so a client never reads a half-written file; mode 0600: the secret is a credential.
  const staging = `${discoveryPath}.${process.pid}.tmp`;
  yield* fs.writeFileString(staging, JSON.stringify(discovery), { mode: 0o600 });
  yield* fs.chmod(staging, 0o600);
  yield* fs.rename(staging, discoveryPath);
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      const current = yield* fs
        .readFileString(discoveryPath)
        .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Discovery))), Effect.option);
      if (Option.isSome(current) && current.value.pid === process.pid) {
        yield* fs.remove(discoveryPath, { force: true });
      }
    }).pipe(Effect.ignore),
  );
  yield* Effect.logInfo('Hub listening').pipe(Effect.annotateLogs({ [HUB_PORT]: hub.port }));
  return hub;
});
