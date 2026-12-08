/**
 * First start of a database file: build it beside the final name, then publish it atomically.
 *
 * The staged file is migrated and committed with the completion marker in one transaction; it is closed cleanly and
 * published with a hard link, which fails instead of overwriting if a database already exists. So no instance ever sees
 * a half-built database and a crash before publication leaves nothing live.
 */
import { randomBytes } from 'node:crypto';

import { Effect, Option } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';

import { BACKUPS_DIRNAME } from './backups.ts';
import type { HubSql } from './hubSql.ts';
import { migrateDatabase, openDatabase, writeCompletion } from './open.ts';
import { StartupFailure } from './startupFailure.ts';

const unwritable = (error: { readonly message: string }) =>
  new StartupFailure({ code: 'home-unwritable', detail: error.message });

const STAGING_MARK = '.starting-';
const SIDECARS = ['', '-wal', '-shm', '-journal'] as const;

/** Staging files this process is building right now (a name's pid alone cannot tell a live starter from a past one of ours). */
const activeStagingNames = new Set<string>();

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EPERM';
  }
};

const stagingBaseName = (entry: string): string => {
  const sidecar = SIDECARS.find(suffix => suffix !== '' && entry.endsWith(suffix));
  return sidecar === undefined ? entry : entry.slice(0, -sidecar.length);
};

/**
 * Removes the staging files (and their sidecars) a starter that no longer exists left behind. Never touches a file
 * another live process, or this one, is still building.
 */
export const discardAbandonedStaging = Effect.fnUntraced(function* (home: string, databaseFile: string) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const prefix = `${databaseFile}${STAGING_MARK}`;
  const entries = yield* fs.readDirectory(home);
  for (const entry of entries.filter(name => name.startsWith(prefix))) {
    const base = stagingBaseName(entry);
    const pid = Number(/^(\d+)-/u.exec(base.slice(prefix.length))?.[1]);
    const abandoned =
      Number.isInteger(pid) && (pid === process.pid ? !activeStagingNames.has(base) : !isProcessAlive(pid));
    if (abandoned) {
      yield* fs.remove(path.join(home, entry), { force: true });
    }
  }
});

/**
 * No database file yet: a first start creates an empty one, but if `sql-backups/` holds a backup the database went
 * missing and HOA must not start empty over it. An absent or empty `sql-backups/` is fine.
 */
export const assertNoRecoveryBackup = Effect.fnUntraced(function* (
  backupsDirectory: string,
): Effect.fn.Return<void, StartupFailure, FileSystem> {
  const fs = yield* FileSystem;
  const exists = yield* fs.exists(backupsDirectory).pipe(Effect.mapError(unwritable));
  if (!exists) {
    return;
  }
  const entries = yield* fs.readDirectory(backupsDirectory).pipe(Effect.mapError(unwritable));
  if (entries.some(entry => entry.endsWith('.sqlite'))) {
    return yield* new StartupFailure({
      code: 'database-missing-backup-exists',
      detail: 'the database file is missing but sql-backups/ contains a copy',
    });
  }
});

export type StageResult = 'lost' | 'published';

/**
 * Builds an empty database, then publishes it as `databaseFile` unless another starter already did (`lost`: re-evaluate
 * the gate and open the published file).
 */
export const stageAndPublish = Effect.fnUntraced(function* (options: {
  readonly databaseFile: string;
  readonly home: string;
}): Effect.fn.Return<StageResult, StartupFailure, FileSystem | Path> {
  const fs = yield* FileSystem;
  const path = yield* Path;
  yield* discardAbandonedStaging(options.home, options.databaseFile).pipe(Effect.mapError(unwritable));

  const stagingName = `${options.databaseFile}${STAGING_MARK}${String(process.pid)}-${randomBytes(4).toString('hex')}`;
  const staging = path.join(options.home, stagingName);
  const published = path.join(options.home, options.databaseFile);

  const build = Effect.scoped(
    Effect.gen(function* () {
      const sql: HubSql = yield* openDatabase(staging, { staging: true });
      yield* migrateDatabase(sql, { backupsDirectory: Option.none() });
      yield* sql
        .withTransaction(writeCompletion(sql))
        .pipe(
          Effect.catchTag('SqlError', error =>
            Effect.fail(new StartupFailure({ code: 'migration-failed', detail: error.message })),
          ),
        );
    }),
  );

  return yield* Effect.acquireUseRelease(
    Effect.sync(() => {
      activeStagingNames.add(stagingName);
    }),
    () =>
      Effect.gen(function* () {
        yield* build;
        return yield* fs.link(staging, published).pipe(
          Effect.as<StageResult>('published'),
          Effect.catch(error =>
            error.reason._tag === 'AlreadyExists'
              ? Effect.succeed<StageResult>('lost')
              : Effect.fail(unwritable(error)),
          ),
        );
      }),
    () =>
      Effect.gen(function* () {
        activeStagingNames.delete(stagingName);
        for (const suffix of SIDECARS) {
          yield* fs.remove(`${staging}${suffix}`, { force: true });
        }
      }).pipe(Effect.ignore),
  );
});

export const backupsDirectoryOf = (home: string) =>
  Effect.gen(function* () {
    const path = yield* Path;
    return path.join(home, BACKUPS_DIRNAME);
  });
