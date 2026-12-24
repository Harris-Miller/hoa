import { chmodSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { assert, describe, it } from '@effect/vitest';
import type { StartupCode } from '@lib/orchestration/protocol';
import { Context, Effect, Exit, Layer, Option, PubSub, Scope } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Migrator, SqlClient } from 'effect/sql';
import { TestClock } from 'effect/testing';

import { makeHubStore } from '../store/hubStore.ts';
import { BACKUPS_DIRNAME, RECOVERY_BACKUP_FILENAME, RECOVERY_BACKUP_INTERVAL_MS } from './backups.ts';
import { stageAndPublish } from './firstStart.ts';
import { migrateDatabase, openDatabase } from './open.ts';
import { PRODUCTION_DATABASE_FILE, startDatabase } from './startup.ts';
import type { Database } from './startup.ts';

const services = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

/** A throwaway HOA home on disk. */
const makeHome = Effect.gen(function* () {
  const fs = yield* FileSystem;
  return yield* fs.makeTempDirectoryScoped({ prefix: 'hoa-hub-db-' });
});

const start = (home: string, databaseFile = PRODUCTION_DATABASE_FILE) => startDatabase({ databaseFile, home });

/** Starts the database in its own scope; the caller closes the scope to simulate the hub exiting. */
const startInScope = Effect.fnUntraced(function* (home: string, databaseFile?: string) {
  const scope = yield* Scope.make();
  const result = yield* start(home, databaseFile).pipe(Scope.provide(scope), Effect.exit);
  return { result, scope };
});

const failureCode = (exit: Exit.Exit<unknown, { readonly code: StartupCode }>): StartupCode | undefined => {
  if (Exit.isSuccess(exit)) {
    return undefined;
  }
  const error = exit.cause.reasons.find(reason => reason._tag === 'Fail');
  return error?._tag === 'Fail' ? error.error.code : undefined;
};

const metaValue = (database: Database, key: string) =>
  database.sql<{ readonly value: string }>`SELECT value FROM meta WHERE key = ${key}`.pipe(
    Effect.map(([row]) => row?.value),
    Effect.orDie,
  );

/** Directory entries, without the `-wal` / `-shm` files an open WAL database keeps beside itself. */
const entries = (directory: string): readonly string[] =>
  readdirSync(directory)
    .filter(name => !name.endsWith('-wal') && !name.endsWith('-shm'))
    .sort();

/** SQLite's own file API happens in real time: let its promises settle while the TestClock stands still. */
const realDelay = (ms: number) =>
  Effect.promise(
    () =>
      new Promise<void>(resolve => {
        setTimeout(resolve, ms);
      }),
  );

describe('hub database first start', () => {
  it.effect('an absent database with no sql-backups creates an empty, complete database and sql-backups', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const database = yield* start(home);

      assert.isDefined(yield* metaValue(database, 'completion'));
      assert.deepStrictEqual(entries(home), [PRODUCTION_DATABASE_FILE, BACKUPS_DIRNAME]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('an absent database with an empty sql-backups creates an empty database', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      mkdirSync(join(home, BACKUPS_DIRNAME));
      const database = yield* start(home);

      assert.isDefined(yield* metaValue(database, 'completion'));
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('an absent database with a recovery backup refuses to start and creates nothing', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      mkdirSync(join(home, BACKUPS_DIRNAME));
      writeFileSync(join(home, BACKUPS_DIRNAME, RECOVERY_BACKUP_FILENAME), 'backup');
      const exit = yield* Effect.exit(start(home));

      assert.strictEqual(failureCode(exit), 'database-missing-backup-exists');
      assert.deepStrictEqual(entries(home), [BACKUPS_DIRNAME]);
      assert.deepStrictEqual(entries(join(home, BACKUPS_DIRNAME)), [RECOVERY_BACKUP_FILENAME]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect.each(['import', 'fresh'])(
    'a database created by the earlier importer (completion mode %s) still opens',
    mode =>
      Effect.gen(function* () {
        const home = yield* makeHome;
        const first = yield* startInScope(home);
        assert.isTrue(Exit.isSuccess(first.result));
        if (Exit.isSuccess(first.result)) {
          yield* first.result.value
            .sql`UPDATE meta SET value = ${JSON.stringify({ mode })} WHERE key = 'completion'`.pipe(Effect.orDie);
        }
        yield* Scope.close(first.scope, Exit.void);

        const second = yield* startInScope(home);
        assert.isTrue(Exit.isSuccess(second.result));
        yield* Scope.close(second.scope, Exit.void);
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('a missing completion marker is database-incomplete', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const first = yield* startInScope(home);
      assert.isTrue(Exit.isSuccess(first.result));
      if (Exit.isSuccess(first.result)) {
        yield* first.result.value.sql`DELETE FROM meta WHERE key = 'completion'`.pipe(Effect.orDie);
      }
      yield* Scope.close(first.scope, Exit.void);

      const second = yield* startInScope(home);
      assert.strictEqual(failureCode(second.result), 'database-incomplete');
      yield* Scope.close(second.scope, Exit.void);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('an existing file that was never migrated (empty) is database-incomplete and left alone', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      writeFileSync(join(home, PRODUCTION_DATABASE_FILE), '');
      const exit = yield* Effect.exit(start(home));

      assert.strictEqual(failureCode(exit), 'database-incomplete');
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('a file that is not a database is database-damaged and is never replaced', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const garbage = 'this is not an sqlite database '.repeat(40);
      writeFileSync(join(home, PRODUCTION_DATABASE_FILE), garbage);
      const exit = yield* Effect.exit(start(home));

      assert.strictEqual(failureCode(exit), 'database-damaged');
      const fs = yield* FileSystem;
      assert.strictEqual(yield* fs.readFileString(join(home, PRODUCTION_DATABASE_FILE)), garbage);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('a second hub on the same file fails with database-in-use while the first stays healthy', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const first = yield* start(home);
      const exit = yield* Effect.exit(start(home));

      assert.strictEqual(failureCode(exit), 'database-in-use');
      const rows = yield* first.sql`SELECT count(*) AS count FROM meta`.pipe(Effect.orDie);
      assert.isAbove(Number(rows[0]?.count), 0);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('two starters racing on an absent database: exactly one wins, the database is published once', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const [a, b] = yield* Effect.all([startInScope(home), startInScope(home)], {
        concurrency: 'unbounded',
      });
      const outcomes = [a.result, b.result];
      assert.strictEqual(outcomes.filter(Exit.isSuccess).length, 1);
      const loser = outcomes.find(Exit.isFailure);
      assert.strictEqual(loser === undefined ? undefined : failureCode(loser), 'database-in-use');
      assert.deepStrictEqual(entries(home), [PRODUCTION_DATABASE_FILE, BACKUPS_DIRNAME]);
      yield* Scope.close(a.scope, Exit.void);
      yield* Scope.close(b.scope, Exit.void);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('discards staging files of a dead starter and its sidecars, never a live one', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const dead = `${PRODUCTION_DATABASE_FILE}.starting-2147483646-deadbeef`;
      const live = `${PRODUCTION_DATABASE_FILE}.starting-${String(process.ppid)}-cafecafe`;
      for (const name of [dead, `${dead}-wal`, `${dead}-shm`, live]) {
        writeFileSync(join(home, name), 'x');
      }
      yield* start(home);

      assert.deepStrictEqual(
        entries(home).filter(name => name.includes('.starting-')),
        [live],
      );
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});

describe('a moved session', () => {
  it.effect('keeps its Reopen cwd and original cwd across a restart', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const first = yield* startInScope(home);
      assert.isTrue(Exit.isSuccess(first.result));
      if (Exit.isSuccess(first.result)) {
        const store = makeHubStore(first.result.value.sql, () => Effect.void);
        const project = yield* store.ensureProject({ cwd: home }).pipe(Effect.orDie);
        const { session } = yield* store
          .createTrackedSession({
            launchTarget: 'codex-acp',
            membership: { _tag: 'project', projectId: project.id },
            origin: 'created',
            record: { cwd: home, sessionId: 's1' },
          })
          .pipe(Effect.orDie);
        yield* store
          .moveSessions({
            cwd: join(home, 'moved'),
            destination: { _tag: 'project', projectCwd: home, projectId: project.id },
            sessions: [
              { launchTarget: 'codex-acp', projectId: project.id, revision: session.revision, sessionId: 's1' },
            ],
          })
          .pipe(Effect.orDie);
      }
      yield* Scope.close(first.scope, Exit.void);

      const second = yield* startInScope(home);
      assert.isTrue(Exit.isSuccess(second.result));
      if (Exit.isSuccess(second.result)) {
        const [row] = yield* makeHubStore(second.result.value.sql, () => Effect.void)
          .listTrackedSessions({ launchTarget: 'codex-acp' })
          .pipe(Effect.orDie);
        assert.deepStrictEqual([row?.cwd, row?.reopenCwd], [home, join(home, 'moved')]);
      }
      yield* Scope.close(second.scope, Exit.void);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});

describe('hub database migrations', () => {
  const second = Migrator.fromRecord({
    '0001_initial': Effect.void,
    '0002_import_tracking': Effect.void,
    '0003_reopen_cwd': Effect.void,
    '0004_extra': Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE extra (id INTEGER PRIMARY KEY)`;
    }),
  });
  const failing = Migrator.fromRecord({
    '0001_initial': Effect.void,
    '0002_import_tracking': Effect.void,
    '0003_reopen_cwd': Effect.void,
    '0004_extra': Effect.fail('boom'),
  });

  const openExisting = (file: string) => openDatabase(file, { staging: false });

  it.effect('a newer schema than this build knows is schema-too-new and is not modified', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const first = yield* startInScope(home);
      if (Exit.isSuccess(first.result)) {
        yield* first.result.value
          .sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (999, 'from_the_future')`.pipe(
          Effect.orDie,
        );
      }
      yield* Scope.close(first.scope, Exit.void);

      const exit = yield* Effect.exit(start(home));
      assert.strictEqual(failureCode(exit), 'schema-too-new');
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('a pending migration keeps a pre-migration copy until it succeeds, then removes it', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const backups = join(home, BACKUPS_DIRNAME);
      const first = yield* startInScope(home);
      yield* Scope.close(first.scope, Exit.void);

      const sql = yield* openExisting(join(home, PRODUCTION_DATABASE_FILE));
      yield* migrateDatabase(sql, {
        backupsDirectory: Option.some(backups),
        migrations: { latestVersion: 4, loader: second },
      });
      const tables = yield* sql<{ readonly name: string }>`SELECT name FROM sqlite_master WHERE name = 'extra'`.pipe(
        Effect.orDie,
      );
      assert.lengthOf(tables, 1);
      assert.notInclude(entries(backups), 'pre-migration-v3.sqlite');
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('a failed migration reports migration-failed and leaves a usable pre-migration copy', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const backups = join(home, BACKUPS_DIRNAME);
      const first = yield* startInScope(home);
      yield* Scope.close(first.scope, Exit.void);

      const sql = yield* openExisting(join(home, PRODUCTION_DATABASE_FILE));
      const exit = yield* Effect.exit(
        migrateDatabase(sql, {
          backupsDirectory: Option.some(backups),
          migrations: { latestVersion: 4, loader: failing },
        }),
      );
      assert.strictEqual(failureCode(exit as Exit.Exit<unknown, { readonly code: StartupCode }>), 'migration-failed');

      const copy = join(backups, 'pre-migration-v3.sqlite');
      const context = yield* Layer.build(SqliteClient.layer({ filename: copy }));
      const copied = Context.get(context, SqliteClient.SqliteClient);
      const rows = yield* copied<{ readonly value: string }>`SELECT value FROM meta WHERE key = 'completion'`.pipe(
        Effect.orDie,
      );
      assert.lengthOf(rows, 1);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('a database that is not backed up (a test database) migrates without a pre-migration copy', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* stageAndPublish({
        home,
        databaseFile: 'hoa-feature-0a1b2c3d.sqlite',
      });
      const first = yield* startInScope(home, 'hoa-feature-0a1b2c3d.sqlite');
      assert.isTrue(Exit.isSuccess(first.result));
      yield* Scope.close(first.scope, Exit.void);
      const production = yield* start(home);
      const other = yield* openExisting(join(home, 'hoa-feature-0a1b2c3d.sqlite'));
      yield* migrateDatabase(other, {
        backupsDirectory: Option.none(),
        migrations: { latestVersion: 4, loader: second },
      });
      const otherTables = yield* other<{
        readonly name: string;
      }>`SELECT name FROM sqlite_master WHERE name = 'extra'`.pipe(Effect.orDie);
      const productionTables = yield* production.sql<{
        readonly name: string;
      }>`SELECT name FROM sqlite_master WHERE name = 'extra'`.pipe(Effect.orDie);
      assert.lengthOf(otherTables, 1);
      assert.lengthOf(productionTables, 0);
      assert.deepStrictEqual(entries(join(home, BACKUPS_DIRNAME)), [RECOVERY_BACKUP_FILENAME]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});

describe('hub database recovery backup', () => {
  const copyOf = (home: string) => join(home, BACKUPS_DIRNAME, RECOVERY_BACKUP_FILENAME);

  const rowCountIn = (file: string) =>
    Effect.scoped(
      Effect.gen(function* () {
        const context = yield* Layer.build(SqliteClient.layer({ filename: file }));
        const sql = Context.get(context, SqliteClient.SqliteClient);
        const rows = yield* sql<{ readonly count: number }>`SELECT count(*) AS count FROM meta`.pipe(Effect.orDie);
        return rows[0]?.count ?? 0;
      }),
    );

  const addMetaRow = (database: Database, key: string) =>
    database.sql`INSERT INTO meta (key, value) VALUES (${key}, '1')`.pipe(Effect.orDie);

  it.effect('writes a consistent recovery copy at startup', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      yield* start(home);
      assert.strictEqual(yield* rowCountIn(copyOf(home)), 1);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('coalesces changes into one copy per interval', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const database = yield* start(home);
      const recovery = Option.getOrThrow(database.recovery);
      const before = yield* rowCountIn(copyOf(home));

      yield* addMetaRow(database, 'a');
      yield* recovery.markDirty;
      yield* addMetaRow(database, 'b');
      yield* recovery.markDirty;
      yield* realDelay(100);
      assert.strictEqual(yield* rowCountIn(copyOf(home)), before, 'not copied before the interval has passed');

      yield* TestClock.adjust(RECOVERY_BACKUP_INTERVAL_MS);
      yield* realDelay(300);
      assert.strictEqual(yield* rowCountIn(copyOf(home)), before + 2, 'one copy carries both changes');
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('refreshes the copy on a clean shutdown', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const { result, scope } = yield* startInScope(home);
      assert.isTrue(Exit.isSuccess(result));
      if (Exit.isSuccess(result)) {
        yield* addMetaRow(result.value, 'late');
      }
      yield* Scope.close(scope, Exit.void);
      assert.strictEqual(yield* rowCountIn(copyOf(home)), 2);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect.skipIf(process.platform === 'win32')('a failed copy reports and keeps the last good copy', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      const database = yield* start(home);
      const recovery = Option.getOrThrow(database.recovery);
      const before = yield* rowCountIn(copyOf(home));
      const flips = yield* PubSub.subscribe(recovery.failingChanges);
      assert.isFalse(yield* recovery.failing);

      yield* addMetaRow(database, 'unsaved');
      chmodSync(join(home, BACKUPS_DIRNAME), 0o500);
      yield* recovery.refreshNow;
      yield* recovery.refreshNow;
      chmodSync(join(home, BACKUPS_DIRNAME), 0o700);

      assert.isTrue(Option.isSome(yield* recovery.lastFailure));
      assert.isTrue(yield* recovery.failing);
      // Announced once when it started failing, not again for a second failed copy.
      assert.isTrue(yield* PubSub.take(flips));
      assert.strictEqual(yield* rowCountIn(copyOf(home)), before);
      assert.deepStrictEqual(entries(join(home, BACKUPS_DIRNAME)), [RECOVERY_BACKUP_FILENAME]);

      yield* recovery.refreshNow;
      assert.isTrue(Option.isNone(yield* recovery.lastFailure));
      assert.isFalse(yield* recovery.failing);
      assert.isFalse(yield* PubSub.take(flips));
      assert.strictEqual(yield* rowCountIn(copyOf(home)), before + 1);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});
