/**
 * The hub binds its port first and opens its database afterwards. While that is not done (or failed) `/health` says so
 * with a closed code, `/clients` answers 503, and an authenticated `POST /shutdown` lets a client restart the hub.
 * A real hub on an ephemeral port; `it.live`: real sockets and timers.
 */
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Effect, Exit, Schema } from 'effect';

import { StartupFailure } from './database/startupFailure.ts';
import { testHubDatabase } from './databaseTesting.ts';
import { startHub } from './hub.ts';
import { clientsQuery, databaseIdentity, HealthPayload, PROTOCOL_VERSION } from './protocol.ts';
import { makeHubStore } from './store/hubStore.ts';
import { connectTestClient } from './testing.ts';

const SECRET = 'test-secret';
const IDENTITY = databaseIdentity('hoa-test.sqlite');

const base = { databaseIdentity: IDENTITY, idleGrace: '5 seconds', port: 0, secret: SECRET } as const;

const url = (port: number, path: string) => `http://127.0.0.1:${String(port)}${path}`;

const health = (port: number) =>
  Effect.promise(async () => Schema.decodeUnknownSync(HealthPayload)(await (await fetch(url(port, '/health'))).json()));

const clientsStatus = (port: number) =>
  Effect.promise(async () => {
    const query = clientsQuery({ appSessionId: 'app-1', clientKind: 'test', secret: SECRET });
    return (await fetch(url(port, `/clients?${query}`))).status;
  });

const postShutdown = (port: number, secret: string) =>
  Effect.promise(async () => (await fetch(url(port, `/shutdown?secret=${secret}`), { method: 'POST' })).status);

describe('hub startup', () => {
  it.effect('only an authenticated client can bootstrap a branch database', () =>
    Effect.gen(function* () {
      const home = mkdtempSync(join(tmpdir(), 'hoa-branch-backup-'));
      const hub = yield* startHub({ ...base, ...testHubDatabase(home, 'hoa.sqlite'), home });
      const database = yield* hub.awaitStartup;
      const production = makeHubStore(database.sql, () => Effect.void);
      yield* production.createProject({
        _tag: 'directory',
        additionalDirectories: [],
        cwd: join(home, 'first'),
        name: 'First',
      });
      const destination = 'hoa-feature-12345678.sqlite';
      const post = (secret: string) =>
        Effect.promise(
          async () =>
            (await fetch(url(hub.port, `/bootstrap?secret=${secret}&database=${destination}`), { method: 'POST' }))
              .status,
        );
      assert.strictEqual(yield* post('wrong'), 401);
      assert.isFalse(existsSync(join(home, destination)));
      const invalid = yield* Effect.promise(
        async () =>
          (await fetch(url(hub.port, `/bootstrap?secret=${SECRET}&database=..%2Fhoa.sqlite`), { method: 'POST' }))
            .status,
      );
      assert.strictEqual(invalid, 400);
      assert.deepStrictEqual(yield* Effect.all([post(SECRET), post(SECRET)], { concurrency: 'unbounded' }), [200, 200]);
      assert.isTrue(existsSync(join(home, destination)));
      yield* production.createProject({
        _tag: 'directory',
        additionalDirectories: [],
        cwd: join(home, 'second'),
        name: 'Second',
      });
      assert.strictEqual(yield* post(SECRET), 200);
      const branchDatabase = yield* testHubDatabase(home, destination).database;
      const branch = makeHubStore(branchDatabase.sql, () => Effect.void);
      assert.deepStrictEqual(
        (yield* branch.listProjects({})).map(project => project.name),
        ['First'],
      );
      const concurrentDestination = 'hoa-concurrent-12345678.sqlite';
      const [response] = yield* Effect.all(
        [
          Effect.promise(
            async () =>
              (
                await fetch(url(hub.port, `/bootstrap?secret=${SECRET}&database=${concurrentDestination}`), {
                  method: 'POST',
                })
              ).status,
          ),
          production.createProject({
            _tag: 'directory',
            additionalDirectories: [],
            cwd: join(home, 'third'),
            name: 'Third',
          }),
        ],
        { concurrency: 'unbounded' },
      );
      assert.strictEqual(response, 200);
      const concurrentDatabase = yield* testHubDatabase(home, concurrentDestination).database;
      const concurrentBranch = makeHubStore(concurrentDatabase.sql, () => Effect.void);
      const names = (yield* concurrentBranch.listProjects({})).map(project => project.name);
      assert.include(names, 'First');
      assert.include(names, 'Second');
    }).pipe(Effect.scoped),
  );
  it.live('while starting: health is not ready, /clients is 503, and /shutdown needs the secret', () =>
    Effect.gen(function* () {
      const hub = yield* startHub({ ...base, database: Effect.never });

      const payload = yield* health(hub.port);
      assert.deepStrictEqual(payload, {
        app: 'hoa-hub',
        databaseIdentity: IDENTITY,
        pid: process.pid,
        protocolVersion: PROTOCOL_VERSION,
        ready: false,
      });
      assert.strictEqual(yield* clientsStatus(hub.port), 503);
      assert.strictEqual(yield* postShutdown(hub.port, 'wrong'), 401);

      assert.strictEqual(yield* postShutdown(hub.port, SECRET), 202);
      yield* hub.awaitIdle.pipe(Effect.timeout('2 seconds'));
    }).pipe(Effect.scoped),
  );

  it.live('a failed startup keeps serving its closed code and can be shut down by a client', () =>
    Effect.gen(function* () {
      const failure = new StartupFailure({ code: 'database-in-use', detail: '/private/path/hoa.sqlite' });
      const hub = yield* startHub({ ...base, database: Effect.fail(failure) });

      const exit = yield* Effect.exit(hub.awaitStartup);
      assert.isTrue(Exit.isFailure(exit));

      const payload = yield* health(hub.port);
      assert.strictEqual(payload.ready, false);
      assert.strictEqual(payload.code, 'database-in-use');
      assert.notInclude(JSON.stringify(payload), 'private');
      assert.strictEqual(yield* clientsStatus(hub.port), 503);

      assert.strictEqual(yield* postShutdown(hub.port, SECRET), 202);
      yield* hub.awaitIdle.pipe(Effect.timeout('2 seconds'));
    }).pipe(Effect.scoped),
  );

  it.live('a failed hub that never receives a shutdown still exits after its idle grace', () =>
    Effect.gen(function* () {
      const failure = new StartupFailure({ code: 'schema-too-new', detail: 'x' });
      const hub = yield* startHub({ ...base, database: Effect.fail(failure), idleGrace: '300 millis' });
      yield* hub.awaitIdle.pipe(Effect.timeout('3 seconds'));
    }).pipe(Effect.scoped),
  );

  it.live('a ready hub reports ready, accepts clients and refuses /shutdown', () =>
    Effect.gen(function* () {
      const hub = yield* startHub({ ...base, ...testHubDatabase() });
      yield* hub.awaitStartup;

      const payload = yield* health(hub.port);
      assert.strictEqual(payload.ready, true);
      assert.notProperty(payload, 'code');

      assert.strictEqual(yield* postShutdown(hub.port, SECRET), 409);
      yield* connectTestClient(hub.port);
    }).pipe(Effect.scoped),
  );
});
