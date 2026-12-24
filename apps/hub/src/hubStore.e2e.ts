/**
 * The Hub store over the real `/clients` WebSocket: two clients on one hub, typed responses, change notifications, and
 * the frame cap. A real hub on an ephemeral port; `it.live`: real sockets and timers.
 */
import { assert, describe, it } from '@effect/vitest';
import { StoreOps, StoreProject, TrackedSessionPayload } from '@lib/orchestration/protocol';
import { Effect, Schema } from 'effect';

import { testHubDatabase } from './databaseTesting.ts';
import { startHub } from './hub.ts';
import { connectTestClient, storeCall, testClientQuery } from './testing.ts';

const hubUp = Effect.gen(function* () {
  const hub = yield* startHub({ ...testHubDatabase(), idleGrace: '5 seconds', port: 0, secret: 'test-secret' });
  yield* hub.awaitStartup;
  return hub;
});

const createProject = (cwd: string) => ({ _tag: 'directory', additionalDirectories: [], cwd, name: 'App' });

describe('Hub store over /clients', () => {
  it.live('a write by one client notifies the other, whose read then sees it', () =>
    Effect.gen(function* () {
      const { port } = yield* hubUp;
      const writer = yield* connectTestClient(port, testClientQuery('app-writer'));
      const reader = yield* connectTestClient(port, testClientQuery('app-reader'));

      const response = yield* storeCall(writer, 'createProject', createProject('/work/app'));
      assert.isTrue(response.ok);
      const created = Schema.decodeUnknownSync(StoreOps.createProject.output)(response.value);

      const notification = yield* Effect.promise(() => reader.waitFor(m => m.type === 'storeChanged'));
      assert.deepStrictEqual(notification.change, { ids: [created.id], kind: 'projects' });

      const listed = yield* storeCall(reader, 'listProjects', {});
      assert.deepStrictEqual(Schema.decodeUnknownSync(Schema.Array(StoreProject))(listed.value), [created]);
    }).pipe(Effect.scoped),
  );

  it.live('the writer gets its response first and the notification for that change after it', () =>
    Effect.gen(function* () {
      const { port } = yield* hubUp;
      const writer = yield* connectTestClient(port, testClientQuery('app-writer'));

      yield* storeCall(writer, 'createProject', createProject('/work/app'), 'write-1');
      yield* Effect.promise(() => writer.waitFor(m => m.type === 'storeChanged'));

      assert.deepStrictEqual(
        writer.received.map(message => message.type),
        ['storeResponse', 'storeChanged'],
      );
    }).pipe(Effect.scoped),
  );

  it.live('a write that fails publishes no notification', () =>
    Effect.gen(function* () {
      const { port } = yield* hubUp;
      const client = yield* connectTestClient(port);
      yield* storeCall(client, 'createProject', createProject('/work/app'));
      yield* Effect.promise(() => client.waitFor(m => m.type === 'storeChanged'));

      const refused = yield* storeCall(client, 'createProject', createProject('/work/app'));
      assert.isFalse(refused.ok);
      yield* storeCall(client, 'listProjects', {});

      assert.deepStrictEqual(
        client.received.map(message => message.type),
        ['storeResponse', 'storeChanged', 'storeResponse', 'storeResponse'],
      );
    }).pipe(Effect.scoped),
  );

  it.live('concurrent identical createProject requests from two clients leave exactly one Project', () =>
    Effect.gen(function* () {
      const { port } = yield* hubUp;
      const a = yield* connectTestClient(port, testClientQuery('app-a'));
      const b = yield* connectTestClient(port, testClientQuery('app-b'));

      const [first, second] = yield* Effect.all(
        [
          storeCall(a, 'createProject', createProject('/work/app')),
          storeCall(b, 'createProject', createProject('/work/app')),
        ],
        { concurrency: 'unbounded' },
      );

      assert.deepStrictEqual([first.ok, second.ok].toSorted(), [false, true]);
      const loser = first.ok === false ? first : second;
      assert.strictEqual((loser.error as { _tag: string })._tag, 'ProjectCollision');
      const listed = yield* storeCall(a, 'listProjects', {});
      assert.lengthOf(listed.value as unknown[], 1);
    }).pipe(Effect.scoped),
  );

  it.live('a store frame that does not decode still gets exactly one typed error', () =>
    Effect.gen(function* () {
      const { port } = yield* hubUp;
      const client = yield* connectTestClient(port);

      const unknownOp = yield* storeCall(client, 'dropEverything', {}, 'req-1');
      assert.deepStrictEqual(unknownOp.error, {
        _tag: 'InvalidStoreRequest',
        message: 'The request could not be read.',
      });

      const badInput = yield* storeCall(client, 'renameProject', { id: 7 }, 'req-2');
      assert.strictEqual(badInput.ok, false);
      assert.strictEqual((badInput.error as { _tag: string })._tag, 'InvalidStoreRequest');
      assert.strictEqual(badInput.requestId, 'req-2');

      client.send({ op: 'listProjects', type: 'store' });
      const noId = yield* Effect.promise(() => client.waitFor(m => m.type === 'storeResponse' && m.requestId === ''));
      assert.strictEqual((noId.error as { _tag: string })._tag, 'InvalidStoreRequest');

      // The connection survives all of that.
      assert.isTrue((yield* storeCall(client, 'listProjects', {}, 'req-3')).ok);
    }).pipe(Effect.scoped),
  );

  it.live('accepts a frame far above the old 1 MiB cap and closes a connection that sends more than 16 MiB', () =>
    Effect.gen(function* () {
      const { port } = yield* hubUp;
      const client = yield* connectTestClient(port);
      const project = Schema.decodeUnknownSync(StoreOps.createProject.output)(
        (yield* storeCall(client, 'createProject', createProject('/work/app'))).value,
      );

      const bigTitle = 'x'.repeat(2 * 1024 * 1024);
      const created = yield* storeCall(client, 'createTrackedSession', {
        launchTarget: 'claude-agent-acp',
        membership: { _tag: 'project', projectId: project.id },
        origin: 'created',
        record: Schema.decodeUnknownSync(TrackedSessionPayload)({ cwd: '/work/app', sessionId: 's1', title: bigTitle }),
      });
      assert.isTrue(created.ok);
      const read = yield* storeCall(client, 'listTrackedSessions', { launchTarget: 'claude-agent-acp' });
      assert.lengthOf(read.value as unknown[], 1);

      client.send({ padding: 'y'.repeat(17 * 1024 * 1024), type: 'store' });
      yield* Effect.promise(() => client.waitClosed).pipe(Effect.timeout('5 seconds'));
    }).pipe(Effect.scoped),
  );
});
