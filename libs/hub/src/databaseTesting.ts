/** Test helper: the hub's database startup against a throwaway HOA home (a real SQLite file), for tests that only need a ready hub. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { SqliteClient } from '@effect/sql-sqlite-node';
import { Context, Effect, Layer } from 'effect';
import type { Scope } from 'effect';
import { Migrator, SqlClient } from 'effect/sql';

import type { HubSql } from './database/hubSql.ts';
import { migrationLoader } from './database/migrations.ts';
import { writeCompletion } from './database/open.ts';
import { startDatabase } from './database/startup.ts';
import { databaseIdentity } from './protocol.ts';
import type { StoreApi, StoreChange } from './protocol.ts';
import { makeHubStore } from './store/hubStore.ts';

const NodeServices = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

/** `HubOptions.database` / `databaseIdentity` for a fresh, empty, non-production database in a new temp home. */
export const testHubDatabase = (
  home = mkdtempSync(join(tmpdir(), 'hoa-hub-db-')),
  databaseFile = 'hoa-test.sqlite',
) => ({
  database: startDatabase({ databaseFile, home, legacyImport: Effect.void }).pipe(Effect.provide(NodeServices)),
  databaseIdentity: databaseIdentity(databaseFile),
});

export type TestHubStore = {
  /** Every change notification the store has published, in order. */
  readonly changes: StoreChange[];
  readonly sql: HubSql;
  readonly store: StoreApi;
};

/**
 * The real Hub store over an in-memory SQLite database (migrated, first start complete). The fake that client tests and
 * hub tests share: same transactions, uniqueness and revisions as the hub, no process and no socket.
 */
export const makeTestHubStore = Effect.fnUntraced(function* (): Effect.fn.Return<TestHubStore, never, Scope.Scope> {
  const context = yield* Layer.build(SqliteClient.layer({ filename: ':memory:' })).pipe(Effect.orDie);
  const sql = Context.get(context, SqliteClient.SqliteClient);
  yield* Migrator.make({})({ loader: migrationLoader }).pipe(
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.orDie,
  );
  yield* writeCompletion(sql, 'fresh').pipe(Effect.orDie);
  const changes: StoreChange[] = [];
  const store = makeHubStore(sql, change =>
    Effect.sync(() => {
      changes.push(change);
    }),
  );
  return { changes, sql, store };
});
