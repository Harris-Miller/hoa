/** Test helper: the hub's database startup against a throwaway HOA home (a real SQLite file), for tests that only need a ready hub. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { Effect, Layer } from 'effect';

import { startDatabase } from './database/startup.ts';
import { databaseIdentity } from './protocol.ts';

const NodeServices = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

/** `HubOptions.database` / `databaseIdentity` for a fresh, empty, non-production database in a new temp home. */
export const testHubDatabase = (
  home = mkdtempSync(join(tmpdir(), 'hoa-hub-db-')),
  databaseFile = 'hoa-test.sqlite',
) => ({
  database: startDatabase({ databaseFile, home, legacyImport: Effect.void }).pipe(Effect.provide(NodeServices)),
  databaseIdentity: databaseIdentity(databaseFile),
});
