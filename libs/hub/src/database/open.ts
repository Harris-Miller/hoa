/**
 * Opening a hub database file: connection settings, the single-owner lock, the integrity and version checks, and
 * migrations. Used both for the temporary file a first start stages and for an existing, published database.
 */
import { SqliteClient } from '@effect/sql-sqlite-node';
import { Context, Effect, Layer, Option } from 'effect';
import type { Scope } from 'effect';
import type { FileSystem } from 'effect/FileSystem';
import type { Path } from 'effect/Path';
import { Migrator, SqlClient } from 'effect/sql';
import type { SqlError } from 'effect/sql/SqlError';

import { discardPreMigrationCopy, makePreMigrationCopy } from './backups.ts';
import type { HubSql } from './hubSql.ts';
import { LATEST_SCHEMA_VERSION, migrationLoader } from './migrations.ts';
import { classifyOpenFailure, StartupFailure } from './startupFailure.ts';

/** How long a second hub waits on a held database before reporting it in use. The driver blocks the event loop meanwhile. */
const BUSY_TIMEOUT = '1 second' as const;

/** The key of the `meta` row that marks a database whose first start completed (its value is `{}`; databases created earlier hold `{"mode":...}`, and only presence is checked). */
export const COMPLETION_KEY = 'completion';

export type OpenOptions = {
  /** A temporary file a first start stages: rollback journal (it is published and reopened), incremental auto-vacuum. */
  readonly staging: boolean;
};

/**
 * Opens `file` as the sole owner. `locking_mode = EXCLUSIVE` (with WAL) keeps every other connection out for as long as
 * this one is open, so a second hub on the same file fails here with `database-in-use`.
 */
export const openDatabase = Effect.fnUntraced(function* (
  file: string,
  options: OpenOptions,
): Effect.fn.Return<HubSql, StartupFailure, Scope.Scope> {
  const context = yield* Layer.build(
    SqliteClient.layer({ busyTimeout: BUSY_TIMEOUT, disableWAL: options.staging, filename: file }),
  ).pipe(Effect.mapError(classifyOpenFailure));
  const sql = Context.get(context, SqliteClient.SqliteClient);
  const run = <A>(statement: Effect.Effect<A, SqlError>) => statement.pipe(Effect.mapError(classifyOpenFailure));

  if (options.staging) {
    // Only effective before the first table exists, so only a new database gets it.
    yield* run(sql`PRAGMA auto_vacuum = INCREMENTAL`);
  } else {
    yield* run(sql`PRAGMA synchronous = NORMAL`);
  }
  yield* run(sql`PRAGMA foreign_keys = ON`);
  yield* run(sql`PRAGMA locking_mode = EXCLUSIVE`);
  // The exclusive lock is taken by the first read or write after the pragma.
  yield* run(sql.withTransaction(Effect.void));
  if (!options.staging) {
    const [check] = yield* run(sql<{ readonly quick_check: string }>`PRAGMA quick_check(1)`);
    if (check?.quick_check !== 'ok') {
      return yield* new StartupFailure({
        code: 'database-damaged',
        detail: `quick_check: ${check?.quick_check ?? '?'}`,
      });
    }
  }
  return sql;
});

/** The newest migration id recorded in the database; `0` when it has none (never migrated). */
export const readSchemaVersion = (sql: HubSql) =>
  Effect.gen(function* () {
    const [table] = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
    `;
    if (table === undefined) {
      return 0;
    }
    const [latest] = yield* sql<{
      readonly latest: number | null;
    }>`SELECT max(migration_id) AS latest FROM effect_sql_migrations`;
    return latest?.latest ?? 0;
  }).pipe(Effect.mapError(classifyOpenFailure));

/** A schema history: the loader and the newest id in it. Production uses {@link bundledMigrations}; tests use a longer one. */
export type MigrationSet = { readonly latestVersion: number; readonly loader: Migrator.Loader };
export const bundledMigrations: MigrationSet = { latestVersion: LATEST_SCHEMA_VERSION, loader: migrationLoader };

export type MigrateOptions = {
  /** Where the pre-migration copy goes; absent for databases that are never backed up (branch databases). */
  readonly backupsDirectory: Option.Option<string>;
  readonly migrations?: MigrationSet;
};

/**
 * Refuses a schema newer than this build knows (`schema-too-new`), keeps a copy of the database under
 * `sql-backups/` until pending migrations succeed, then runs them. A failed migration leaves that copy in place.
 */
export const migrateDatabase = Effect.fnUntraced(function* (
  sql: HubSql,
  options: MigrateOptions,
): Effect.fn.Return<void, StartupFailure, FileSystem | Path> {
  const { latestVersion, loader } = options.migrations ?? bundledMigrations;
  const version = yield* readSchemaVersion(sql);
  if (version > latestVersion) {
    return yield* new StartupFailure({
      code: 'schema-too-new',
      detail: `database schema ${String(version)}, this build knows ${String(latestVersion)}`,
    });
  }
  const preserve = version > 0 && version < latestVersion && Option.isSome(options.backupsDirectory);
  if (preserve && Option.isSome(options.backupsDirectory)) {
    yield* makePreMigrationCopy(sql, options.backupsDirectory.value, version).pipe(
      Effect.mapError(error => new StartupFailure({ code: 'migration-failed', detail: error.message })),
    );
  }
  yield* Migrator.make({})({ loader }).pipe(
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.mapError(error => new StartupFailure({ code: 'migration-failed', detail: error.message })),
  );
  if (preserve && Option.isSome(options.backupsDirectory)) {
    yield* discardPreMigrationCopy(options.backupsDirectory.value, version);
  }
});

export const readCompletion = (sql: HubSql) =>
  sql<{ readonly value: string }>`SELECT value FROM meta WHERE key = ${COMPLETION_KEY}`.pipe(
    Effect.map(([row]) => Option.fromNullishOr(row?.value)),
    Effect.mapError(classifyOpenFailure),
  );

export const writeCompletion = (sql: HubSql) =>
  // Only the row's presence is validated; earlier databases hold {"mode":...}.
  sql`INSERT INTO meta (key, value) VALUES (${COMPLETION_KEY}, '{}')`.pipe(
    Effect.asVoid,
    Effect.mapError(error => new StartupFailure({ code: 'migration-failed', detail: error.message })),
  );
