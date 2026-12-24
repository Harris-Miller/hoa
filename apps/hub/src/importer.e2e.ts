/**
 * Cross-home import between two real hubs (root ADR 0008): a source that is running (its `/snapshot`) or stopped (a
 * read-only copy of its file), and the legacy branch databases. `it.live`: real sockets, files and SQLite.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { discoveryFilename, LegacyBranchImportReport, PeerImportResult } from '@lib/orchestration/protocol';
import type { HubProfile, StoreApi } from '@lib/orchestration/protocol';
import { Effect, Exit, Layer, Schema, Scope } from 'effect';

import type { Database } from './database/startup.ts';
import { PRODUCTION_DATABASE_FILE, startDatabase } from './database/startup.ts';
import { runHubProcess } from './hubProcess.ts';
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
  // A second window on the same hub: it only sees what is broadcast.
  const watch = Effect.gen(function* () {
    const other = yield* connectTestClient(hub.port, query.toString());
    return (kind: string) =>
      Effect.promise(() =>
        other.waitFor(m => m.type === 'storeChanged' && (m.change as { kind: string }).kind === kind),
      );
  });
  return {
    importFromPeer: call('importFromPeer').pipe(Effect.map(Schema.decodeUnknownSync(PeerImportResult))),
    legacyStatus: call('legacyBranchImportStatus').pipe(Effect.map(Schema.decodeUnknownSync(LegacyBranchImportReport))),
    port: hub.port,
    retryLegacy: call('retryLegacyBranchImports').pipe(Effect.map(Schema.decodeUnknownSync(LegacyBranchImportReport))),
    sql: database.sql,
    store: storeOf(database),
    watch,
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

/** Staging directories hold nothing once a request is over (absent when nothing was ever staged). */
const assertNothingStaged = (...homes: string[]) => {
  for (const directory of homes.flatMap(home => [join(home, 'tmp-import'), join(home, 'tmp-snapshots')])) {
    assert.deepStrictEqual(existsSync(directory) ? readdirSync(directory) : [], [], directory);
  }
};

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
      const changed = yield* dev.watch;

      const first = yield* dev.importFromPeer;
      assert.strictEqual(first._tag === 'imported' && first.sourceState, 'running');
      assert.deepStrictEqual(added(first), [1, 1, 2, 1]);
      yield* changed('projects');
      yield* changed('workstreams');
      yield* changed('sessions');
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

  it.live('production pulls from a running HOA Dev', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      const prod = yield* startHubAt('prod', prodHome, devHome);
      const dev = yield* startHubAt('dev', devHome, prodHome);
      yield* seed(dev.store);
      const result = yield* prod.importFromPeer;
      assert.strictEqual(result._tag === 'imported' && result.sourceState, 'running');
      assert.deepStrictEqual(added(result), [1, 1, 2, 1]);
      assert.lengthOf(yield* sessionsOf(prod.store), 2);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('keeps the member order of a Workstream, after the members already here', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      const adopt = (store: StoreApi, sessionId: string, workstreamId: string) =>
        store.adoptSession({ launchTarget: 'claude-agent-acp', sessionId, workstreamId });
      const membersOf = (store: StoreApi) =>
        store.listWorkstreams({}).pipe(Effect.map(([first]) => first?.sessions.map(s => s.sessionId)));
      const prod = yield* startHubAt('prod', prodHome, devHome);
      const dev = yield* startHubAt('dev', devHome, prodHome);
      const { id } = yield* prod.store.createWorkstream({ name: 'Ordered' });
      yield* track(prod.store, '/work/app', 'z');
      yield* adopt(prod.store, 'z', id);
      yield* dev.importFromPeer;
      for (const sessionId of ['a', 'b', 'c']) {
        yield* track(prod.store, '/work/app', sessionId);
      }
      for (const sessionId of ['c', 'a', 'b']) {
        yield* adopt(prod.store, sessionId, id);
      }
      yield* dev.importFromPeer;
      assert.deepStrictEqual(yield* membersOf(dev.store), ['z', 'c', 'a', 'b']);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('a merge that fails part way changes nothing', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      yield* withClosedDatabase(prodHome, seed);
      const dev = yield* startHubAt('dev', devHome, prodHome);
      yield* track(dev.store, '/work/mine', 'mine');
      const contents = Effect.gen(function* () {
        return {
          projects: yield* dev.store.listProjects({}),
          sessions: yield* sessionsOf(dev.store),
          workstreams: yield* dev.store.listWorkstreams({}),
        };
      });
      const before = yield* contents;
      // Links are inserted last, after the Projects, Workstreams and sessions.
      yield* dev.sql`
        CREATE TRIGGER fail_links BEFORE INSERT ON session_links BEGIN SELECT RAISE(ABORT, 'injected'); END`;
      assert.isTrue(Exit.isFailure(yield* Effect.exit(dev.importFromPeer)));
      assert.deepStrictEqual(yield* contents, before);

      yield* dev.sql`DROP TRIGGER fail_links`;
      assert.deepStrictEqual(added(yield* dev.importFromPeer), [1, 1, 2, 1]);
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
      // An existing session is skipped before its exclusion is read, so check the exclusion itself is gone.
      assert.lengthOf(yield* dev.sql`SELECT 1 FROM removed_sessions`, 0);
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
      assertNothingStaged(devHome, prodHome, busy);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('passes on why a running source failed to start', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      writeFileSync(join(prodHome, PRODUCTION_DATABASE_FILE), 'garbage'.repeat(1000));
      const broken = yield* runHubProcess({
        buildTarget: 'prod',
        databaseFile: PRODUCTION_DATABASE_FILE,
        home: prodHome,
        idleGrace: '30 seconds',
        port: 0,
      });
      assert.isTrue(Exit.isFailure(yield* Effect.exit(broken.awaitStartup)));
      const dev = yield* startHubAt('dev', devHome, prodHome);
      // From its `/health`; without the code this would read as 'source-busy'.
      assert.strictEqual(added(yield* dev.importFromPeer), 'database-damaged');
      assertNothingStaged(devHome, prodHome);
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
      const changed = yield* dev.watch;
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
      const pruned = yield* dev.retryLegacy;
      assert.deepStrictEqual(
        pruned.entries.map(e => e.filename),
        [good],
      );

      yield* withClosedDatabase(prodHome, store => track(store, '/work/a', 'legacy-b'), bad);
      const retried = yield* dev.retryLegacy;
      assert.deepStrictEqual(
        retried.entries.map(e => e.status),
        ['imported', 'imported'],
      );
      assert.deepStrictEqual(yield* dev.legacyStatus, retried);
      yield* changed('legacyImports');
      yield* changed('projects');
      yield* changed('sessions');
      assert.lengthOf(yield* sessionsOf(dev.store), 2);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('production wins over an older copy of it in a legacy branch database', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      const legacy = 'hoa-feature-a-0a1b2c3d.sqlite';
      yield* withClosedDatabase(prodHome, store => track(store, '/work/app', 's1', 'Old title'), legacy);
      yield* withClosedDatabase(prodHome, store => track(store, '/work/app', 's1', 'New title'));
      const dev = yield* startHubAt('dev', devHome, prodHome);
      const report = yield* dev.retryLegacy;
      assert.deepStrictEqual(
        report.entries.map(e => [e.status, e.sessionsAdded]),
        [['imported', 0]],
      );
      const sessions = yield* sessionsOf(dev.store);
      assert.deepStrictEqual(
        sessions.map(s => s.payload.title),
        ['New title'],
      );
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.live('legacy branch databases wait while production is busy', () =>
    Effect.gen(function* () {
      const [prodHome, devHome] = [newHome(), newHome()];
      const legacy = 'hoa-feature-a-0a1b2c3d.sqlite';
      yield* withClosedDatabase(prodHome, store => track(store, '/work/app', 's1', 'Old title'), legacy);
      yield* withClosedDatabase(prodHome, store => track(store, '/work/app', 's1', 'New title'));
      const owner = yield* Scope.make();
      yield* startDatabase({ databaseFile: PRODUCTION_DATABASE_FILE, home: prodHome }).pipe(Scope.provide(owner));
      const dev = yield* startHubAt('dev', devHome, prodHome);
      const waiting = yield* dev.retryLegacy;
      assert.deepStrictEqual(
        waiting.entries.map(e => [e.status, e.code]),
        [['failed', 'source-busy']],
      );
      assert.lengthOf(yield* sessionsOf(dev.store), 0);

      yield* Scope.close(owner, Exit.void);
      const retried = yield* dev.retryLegacy;
      assert.deepStrictEqual(
        retried.entries.map(e => e.status),
        ['imported'],
      );
      const sessions = yield* sessionsOf(dev.store);
      assert.strictEqual(sessions[0]?.payload.title, 'New title');
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});
