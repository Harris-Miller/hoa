import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

/**
 * The hub binds its port first and opens its database afterwards. While that is not done (or failed) `/health` says so
 * with a closed code, `/clients` answers 503, and an authenticated `POST /shutdown` lets a client restart the hub.
 * A real hub on an ephemeral port; `it.live`: real sockets and timers.
 */
import { assert, describe, it } from '@effect/vitest';
import {
  clientsQuery,
  databaseIdentity,
  HealthPayload,
  makeFeedAssembler,
  PROTOCOL_VERSION,
} from '@lib/orchestration/protocol';
import type { FeedChunkFrame } from '@lib/orchestration/protocol';
import { Effect, Exit, Schema } from 'effect';

import { StartupFailure } from './database/startupFailure.ts';
import { testHubDatabase } from './databaseTesting.ts';
import { startHub } from './hub.ts';
import { connectTestClient } from './testing.ts';

const SECRET = 'test-secret';
const IDENTITY = databaseIdentity('hoa-test.sqlite');

const base = { databaseIdentity: IDENTITY, idleGrace: '5 seconds', port: 0, secret: SECRET } as const;

const url = (port: number, path: string) => `http://127.0.0.1:${String(port)}${path}`;

const health = (port: number) =>
  Effect.promise(async () => Schema.decodeUnknownSync(HealthPayload)(await (await fetch(url(port, '/health'))).json()));

const clientsStatus = (port: number) =>
  Effect.promise(async () => {
    const query = clientsQuery({ appSessionId: 'app-1', clientKind: 'test', secret: SECRET, windowId: 'window-1' });
    return (await fetch(url(port, `/clients?${query}`))).status;
  });

const postShutdown = (port: number, secret: string) =>
  Effect.promise(async () => (await fetch(url(port, `/shutdown?secret=${secret}`), { method: 'POST' })).status);

describe('hub startup', () => {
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

  it.live('idle grace starts after a slow startup settles', () =>
    Effect.gen(function* () {
      const hub = yield* startHub({
        ...base,
        database: Effect.sleep('300 millis').pipe(
          Effect.andThen(Effect.fail(new StartupFailure({ code: 'schema-too-new', detail: 'x' }))),
        ),
        idleGrace: '100 millis',
      });

      const earlyIdle = yield* hub.awaitIdle.pipe(Effect.timeoutOption('200 millis'));
      assert.strictEqual(earlyIdle._tag, 'None');
      yield* hub.awaitStartup.pipe(Effect.ignore);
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

  it.live('publishes CLI detection from the Hub startup environment to every window', () =>
    Effect.gen(function* () {
      const home = yield* Effect.acquireRelease(
        Effect.sync(() => mkdtempSync(join(tmpdir(), 'hoa-hub-path-'))),
        value =>
          Effect.sync(() => {
            rmSync(value, { force: true, recursive: true });
          }),
      );
      const cli = join(home, process.platform === 'win32' ? 'claude.exe' : 'claude');
      writeFileSync(cli, '');
      writeFileSync(
        join(home, 'settings.json'),
        JSON.stringify({
          providerEnabled: {
            'claude-agent-acp': false,
            'codex-acp': false,
            'antigravity-acp': false,
            'cursor-acp': false,
          },
        }),
      );
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const previous = process.env.PATH;
          process.env.PATH = [home, previous].join(delimiter);
          return previous;
        }),
        previous =>
          Effect.sync(() => {
            if (previous === undefined) delete process.env.PATH;
            else process.env.PATH = previous;
          }),
      );
      const hub = yield* startHub({ ...base, ...testHubDatabase(home), home, prepareSettings: Effect.void });
      yield* hub.awaitStartup;
      for (const windowId of ['desktop', 'vscode']) {
        const query = clientsQuery({ appSessionId: windowId, clientKind: 'test', secret: SECRET, windowId });
        const window = yield* connectTestClient(hub.port, query);
        const assembler = makeFeedAssembler();
        window.send({ feed: { kind: 'summary' }, type: 'subscribe' });
        const chunk = (yield* Effect.promise(() =>
          window.waitFor(frame => frame.type === 'feedChunk'),
        )) as unknown as FeedChunkFrame;
        window.send({ seq: chunk.seq, type: 'feedAck' });
        const update = assembler.accept(chunk);
        assert.isTrue(update._tag === 'Applied' && 'providers' in update.state);
        if (update._tag !== 'Applied' || !('providers' in update.state)) return;
        assert.deepStrictEqual(update.state.providers['claude-agent-acp'].requirements?.info?.cli, {
          _tag: 'Found',
          path: cli,
        });
      }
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
