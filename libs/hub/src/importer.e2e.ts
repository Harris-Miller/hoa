/**
 * Cross-home import between two real hubs (root ADR 0008): a source that is running (its `/snapshot`) or stopped (a
 * read-only copy of its file), and the legacy branch databases. `it.live`: real sockets, files and SQLite.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { Effect, Exit, Layer, Schema, Scope } from 'effect';

import type { Database } from './database/startup.ts';
import { PRODUCTION_DATABASE_FILE, startDatabase } from './database/startup.ts';
import { runHubProcess } from './hubProcess.ts';
import { discoveryFilename, LegacyBranchImportReport, PeerImportResult } from './protocol.ts';
import type { HubProfile, StoreApi } from './protocol.ts';
import { makeHubStore } from './store/hubStore.ts';
import { connectTestClient, storeCall, testClientQuery } from './testing.ts';

const services = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);
const newHome = () => mkdtempSync(join(tmpdir(), 'hoa-import-'));
const storeOf = (database: Database) => makeHubStore(database.sql, () => Effect.void);

const startHubAt = Effect.fnUntraced(function* (profile: HubProfile, home: string, peerHome: string) {
  const hub = yield* runHubProcess({
    buildTarget: profile,
    databaseFile: PRODUCTION_DATABASE_FILE,
    home,
    idleGrace: '30 seconds',
    peerHome,
    port: 0,
  });
  const database = yield* hub.awaitStartup;
  const discovery = JSON.parse(readFileSync(join(home, discoveryFilename(profile)), 'utf8')) as { secret: string };
  const query = new URLSearchParams(testClientQuery());
  query.set('secret', discovery.secret);
  const client = yield* connectTestClient(hub.port, query.toString());
  // Suspended: every run is a new request.
  const call = (op: string) =>
    Effect.suspend(() => storeCall(client, op, {})).pipe(Effect.map(response => response.value));
  return {
    importFromPeer: call('importFromPeer').pipe(Effect.map(Schema.decodeUnknownSync(PeerImportResult))),
    legacyStatus: call('legacyBranchImportStatus').pipe(Effect.map(Schema.decodeUnknownSync(LegacyBranchImportReport))),
    port: hub.port,
    retryLegacy: call('retryLegacyBranchImports').pipe(Effect.map(Schema.decodeUnknownSync(LegacyBranchImportReport))),
    store: storeOf(database),
  };
});

/** Opens (creating) a database no hub serves, runs `use`, and closes it. */
const withClosedDatabase = <A, E>(
  home: string,
  use: (store: StoreApi) => Effect.Effect<A, E>,
  databaseFile = PRODUCTION_DATABASE_FILE,
) => Effect.scoped(startDatabase({ databaseFile, home }).pipe(Effect.flatMap(database => use(storeOf(database)))));

const track = (store: StoreApi, cwd: string, sessionId: string, title = sessionId) =>
  Effect.gen(function* () {
    const project = yield* store.ensureProject({ cwd });
    return yield* store.createTrackedSession({
      launchTarget: 'claude-agent-acp',
      membership: { _tag: 'project', projectId: project.id },
      origin: 'created',
      record: { cwd, sessionId, title },
    });
  });

const sessionsOf = (store: StoreApi) => store.listTrackedSessions({ launchTarget: 'claude-agent-acp' });

/** A workstream with two linked sessions, one pinned. */
const seed = (store: StoreApi) =>
  Effect.gen(function* () {
    yield* track(store, '/work/app', 's1');
    yield* track(store, '/work/app', 's2');
    const workstream = yield* store.createWorkstream({ name: 'Ship it' });
    yield* store.adoptSession({ launchTarget: 'claude-agent-acp', sessionId: 's1', workstreamId: workstream.id });
    yield* store.pinSession({ launchTarget: 'claude-agent-acp', sessionId: 's2' });
    yield* store.recordSessionLink({
      from: { launchTarget: 'claude-agent-acp', sessionId: 's1' },
      kind: 'handoff',
      to: { launchTarget: 'claude-agent-acp', sessionId: 's2' },
    });
  });

const added = (result: PeerImportResult) =>
  result._tag === 'imported'
    ? [result.projectsAdded, result.workstreamsAdded, result.sessionsAdded, result.linksAdded]
    : result.code;

describe('cross-home import', () => {
  it.live('pulls from a running source, including fresh writes, and never duplicates', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      const prod = yield* startHubAt('prod', prodHome, devHome);
      const dev = yield* startHubAt('dev', devHome, prodHome);
      yield* seed(prod.store);

      const first = yield* dev.importFromPeer;
      assert.strictEqual(first._tag === 'imported' && first.sourceState, 'running');
      assert.deepStrictEqual(added(first), [1, 1, 2, 1]);
      yield* track(prod.store, '/work/app', 's3');
      const overlapping = yield* Effect.all([dev.importFromPeer, dev.importFromPeer], { concurrency: 'unbounded' });
      assert.deepStrictEqual(overlapping.map(added).toSorted(), [
        [0, 0, 0, 0],
        [0, 0, 1, 0],
      ]);

      const sessions = yield* sessionsOf(dev.store);
      assert.deepStrictEqual(sessions.map(s => s.sessionId).toSorted(), ['s1', 's2', 's3']);
      assert.isNotNull(sessions.find(s => s.sessionId === 's2')?.pinnedAt);
      const [workstream] = yield* dev.store.listWorkstreams({});
      assert.deepStrictEqual(workstream?.sessions, [{ launchTarget: 'claude-agent-acp', sessionId: 's1' }]);
      // Nothing staged is left behind, on either side.
      assert.deepStrictEqual(readdirSync(join(devHome, 'tmp-import')), []);
      assert.deepStrictEqual(readdirSync(join(prodHome, 'tmp-snapshots')), []);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('pulls from a stopped source, reuses equivalent Projects and keeps what exists here', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      yield* withClosedDatabase(devHome, store =>
        Effect.gen(function* () {
          yield* seed(store);
          yield* store.createProject({ _tag: 'workspace', name: 'Theirs', workspaceFile: '/w/a.code-workspace' });
        }),
      );
      const prod = yield* startHubAt('prod', prodHome, devHome);
      const mine = yield* prod.store.createProject({
        _tag: 'workspace',
        name: 'Mine',
        workspaceFile: '/w/a.code-workspace',
      });
      const app = yield* prod.store.createProject({
        _tag: 'directory',
        additionalDirectories: [],
        cwd: '/work/app',
        name: 'Renamed here',
      });
      yield* track(prod.store, '/work/app', 's1', 'My title');

      const result = yield* prod.importFromPeer;
      assert.strictEqual(result._tag === 'imported' && result.sourceState, 'stopped');
      assert.strictEqual(result._tag === 'imported' && result.sessionsSkippedExisting, 1);
      assert.deepStrictEqual(added(result), [0, 1, 1, 1]);
      const projects = yield* prod.store.listProjects({});
      assert.deepStrictEqual(
        projects.map(p => [p.id, p.name]),
        [
          [mine.id, 'Mine'],
          [app.id, 'Renamed here'],
        ],
      );
      const sessions = yield* sessionsOf(prod.store);
      assert.strictEqual(sessions.find(s => s.sessionId === 's1')?.payload.title, 'My title');
      assert.isNull(sessions.find(s => s.sessionId === 's1')?.workstreamId);
      assert.strictEqual(sessions.find(s => s.sessionId === 's2')?.projectId, app.id);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('a session removed here stays removed until it is tracked again', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      yield* withClosedDatabase(prodHome, store => track(store, '/work/app', 's1'));
      const dev = yield* startHubAt('dev', devHome, prodHome);
      yield* dev.importFromPeer;
      const [session] = yield* sessionsOf(dev.store);
      yield* dev.store.deleteTrackedSession({
        launchTarget: 'claude-agent-acp',
        revision: session.revision,
        sessionId: 's1',
      });

      const again = yield* dev.importFromPeer;
      assert.strictEqual(again._tag === 'imported' && again.sessionsSkippedRemoved, 1);
      assert.lengthOf(yield* sessionsOf(dev.store), 0);

      yield* track(dev.store, '/work/app', 's1');
      const after = yield* dev.importFromPeer;
      assert.strictEqual(after._tag === 'imported' && after.sessionsSkippedExisting, 1);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('reports why a source cannot be read and leaves this database alone', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      const dev = yield* startHubAt('dev', devHome, prodHome);
      assert.strictEqual(added(yield* dev.importFromPeer), 'source-not-found');

      const source = join(prodHome, PRODUCTION_DATABASE_FILE);
      writeFileSync(source, 'garbage'.repeat(1000));
      assert.strictEqual(added(yield* dev.importFromPeer), 'database-damaged');

      writeFileSync(source, '');
      assert.strictEqual(added(yield* dev.importFromPeer), 'database-incomplete');

      const newer = newHome();
      yield* withClosedDatabase(newer, store => track(store, '/work/app', 's1'));
      const db = new DatabaseSync(join(newer, PRODUCTION_DATABASE_FILE));
      db.exec("INSERT INTO effect_sql_migrations (migration_id, name) VALUES (999, 'future')");
      db.close();
      writeFileSync(source, readFileSync(join(newer, PRODUCTION_DATABASE_FILE)));
      assert.strictEqual(added(yield* dev.importFromPeer), 'schema-too-new');

      // Held by an owner that publishes no discovery file.
      const owner = yield* Scope.make();
      const busy = newHome();
      yield* startDatabase({ databaseFile: PRODUCTION_DATABASE_FILE, home: busy }).pipe(Scope.provide(owner));
      const other = yield* startHubAt('dev', newHome(), busy);
      assert.strictEqual(added(yield* other.importFromPeer), 'source-busy');
      yield* Scope.close(owner, Exit.void);

      assert.lengthOf(yield* sessionsOf(dev.store), 0);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('a running source of another profile or a bad snapshot secret is refused', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      const prod = yield* startHubAt('prod', prodHome, devHome);
      const refused = yield* Effect.promise(() =>
        fetch(`http://127.0.0.1:${String(prod.port)}/snapshot?secret=wrong`, { method: 'POST' }),
      );
      assert.strictEqual(refused.status, 401);

      // The peer home's `hub-dev.json` points at a hub that does not serve the dev database.
      mkdirSync(devHome, { recursive: true });
      writeFileSync(join(devHome, discoveryFilename('dev')), readFileSync(join(prodHome, discoveryFilename('prod'))));
      assert.strictEqual(added(yield* prod.importFromPeer), 'incompatible-hub');
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('HOA Dev imports each legacy branch database once, keeps the originals and retries failures', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      const good = 'hoa-feature-a-0a1b2c3d.sqlite';
      const bad = 'hoa-feature-b-0a1b2c3d.sqlite';
      yield* withClosedDatabase(prodHome, store => track(store, '/work/a', 'legacy-a'), good);
      writeFileSync(join(prodHome, bad), 'garbage'.repeat(1000));
      const original = readFileSync(join(prodHome, good));

      const dev = yield* startHubAt('dev', devHome, prodHome);
      // Startup imports in the background; a retry queues behind it.
      const report = yield* dev.retryLegacy;
      assert.deepStrictEqual(
        report.entries.map(e => [e.filename, e.status, e.code, e.sessionsAdded]),
        [
          [good, 'imported', null, 1],
          [bad, 'failed', 'database-damaged', 0],
        ],
      );
      assert.deepStrictEqual(readFileSync(join(prodHome, good)), original);
      assert.lengthOf(yield* sessionsOf(dev.store), 1);

      rmSync(join(prodHome, bad));
      yield* withClosedDatabase(prodHome, store => track(store, '/work/a', 'legacy-b'), bad);
      const retried = yield* dev.retryLegacy;
      assert.deepStrictEqual(
        retried.entries.map(e => e.status),
        ['imported', 'imported'],
      );
      assert.deepStrictEqual(yield* dev.legacyStatus, retried);
      assert.lengthOf(yield* sessionsOf(dev.store), 2);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});
