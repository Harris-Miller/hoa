/**
 * The hub's database startup, run after it has bound its port: open or stage the database, migrate, and set up the
 * recovery backup. Fails with a {@link StartupFailure} whose closed code `/health` reports.
 */
import { Effect, Option, Schema } from 'effect';
import type { Scope } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';

import { BranchDatabaseFile, databaseIdentity, PRODUCTION_DATABASE_FILE } from '../protocol.ts';
import type { StoreChangeSink } from '../store/hubStore.ts';
import { gitPrimaryRootOf, makeConsolidationBackup, runWorktreeConsolidation } from '../worktreeConsolidation.ts';
import { BACKUPS_DIRNAME, makeRecoveryBackups } from './backups.ts';
import type { RecoveryBackups } from './backups.ts';
import { assertNoRecoveryBackup, stageAndPublish } from './firstStart.ts';
import type { HubSql } from './hubSql.ts';
import { migrateDatabase, openDatabase, readCompletion, readSchemaVersion } from './open.ts';
import { StartupFailure } from './startupFailure.ts';

/** The production and packaged-dev database, and the only one that is backed up. Branch databases are not. */
export { PRODUCTION_DATABASE_FILE };

export type DatabaseOptions = {
  /** The file name (no directory) inside `home`. */
  readonly databaseFile: string;
  readonly home: string;
};

export type Database = {
  /** Non-secret and path-free: what `/health` and the discovery file carry to name this database. */
  readonly identity: string;
  /** Absent for a database that is never backed up (branch databases). */
  readonly recovery: Option.Option<RecoveryBackups>;
  readonly sql: HubSql;
  /**
   * Temporary: remove before the first beta (#645). Runs the worktree consolidation (see `worktreeConsolidation.ts`),
   * announcing what it changed to `notify`; the hub forks it in the background once it is ready. Absent for a test database.
   */
  readonly worktreeConsolidation?: (notify: StoreChangeSink) => Effect.Effect<void>;
};

const unwritable = (error: { readonly message: string }) =>
  new StartupFailure({ code: 'home-unwritable', detail: error.message });

/** At most two rounds: a starter that loses the publication race re-evaluates and opens the file the winner published. */
const MAX_ROUNDS = 2;

export const startDatabase = Effect.fnUntraced(function* (
  options: DatabaseOptions,
): Effect.fn.Return<Database, StartupFailure, Scope.Scope | FileSystem | Path> {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const production = options.databaseFile === PRODUCTION_DATABASE_FILE;
  const databasePath = path.join(options.home, options.databaseFile);
  const backupsDirectory = path.join(options.home, BACKUPS_DIRNAME);

  yield* fs.makeDirectory(options.home, { recursive: true }).pipe(Effect.mapError(unwritable));

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const exists = yield* fs.exists(databasePath).pipe(Effect.mapError(unwritable));
    if (exists) {
      break;
    }
    if (Option.isSome(Schema.decodeUnknownOption(BranchDatabaseFile)(options.databaseFile))) {
      return yield* new StartupFailure({
        code: 'database-incomplete',
        detail: 'the branch database has not been bootstrapped',
      });
    }
    if (production) {
      yield* assertNoRecoveryBackup(backupsDirectory);
    }
    const result = yield* stageAndPublish({ databaseFile: options.databaseFile, home: options.home });
    if (result === 'published') {
      break;
    }
  }

  const sql = yield* openDatabase(databasePath, { staging: false });
  if ((yield* readSchemaVersion(sql)) === 0) {
    // An existing file that this HOA never staged (empty, or someone else's database): never migrate into it.
    return yield* new StartupFailure({ code: 'database-incomplete', detail: 'the file has no migration history' });
  }
  yield* migrateDatabase(sql, { backupsDirectory: production ? Option.some(backupsDirectory) : Option.none() });
  const completion = yield* readCompletion(sql).pipe(Effect.catch(() => Effect.succeed(Option.none<string>())));
  if (Option.isNone(completion)) {
    return yield* new StartupFailure({ code: 'database-incomplete', detail: 'the completion marker is missing' });
  }

  const recovery = production ? Option.some(yield* makeRecoveryBackups(sql, backupsDirectory)) : Option.none();
  if (Option.isSome(recovery)) {
    // Registered after the client, so on a clean shutdown it runs while the database is still open.
    yield* Effect.addFinalizer(() => recovery.value.refreshNow);
    yield* recovery.value.refreshNow;
  }
  // Temporary: remove before the first beta (#645).
  const services = yield* Effect.context<FileSystem | Path>();
  const worktreeConsolidation = (notify: StoreChangeSink) =>
    runWorktreeConsolidation({
      backup: makeConsolidationBackup(sql, backupsDirectory).pipe(Effect.provideContext(services)),
      exists: directory => fs.exists(directory).pipe(Effect.orElseSucceed(() => false)),
      notify,
      primaryRootOf: gitPrimaryRootOf,
      sql,
    }).pipe(Effect.asVoid);
  return { identity: databaseIdentity(options.databaseFile), recovery, sql, worktreeConsolidation };
});
