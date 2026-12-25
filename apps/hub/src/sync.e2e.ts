/**
 * Session sync and attachments at the public seams: a real Hub on localhost, its Harness running the scripted mock ACP
 * agent as a real process, and `/clients` WebSocket windows. `it.live`: real processes, sockets and timers.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { makeFeedAssembler } from '@lib/orchestration/protocol';
import type { FeedChunkFrame, FeedRef, SessionKey } from '@lib/orchestration/protocol';
import { Effect, Fiber, Schedule } from 'effect';

import { testHubDatabase } from './databaseTesting.ts';
import type { SessionRef } from './harness.ts';
import { startHub } from './hub.ts';
import type { HubOptions } from './hub.ts';
import { connectTestClient, testClientQuery } from './testing.ts';

const MOCK_ENTRY = join(import.meta.dirname, '../../../libs/mock-acp-agent/src/main.ts');
const TARGET = 'mock-acp';

type SessionState = {
  readonly draft: { readonly text: string; readonly version: number } | null;
  readonly session: {
    readonly pendingClientRequest?: string;
    readonly pendingElicitation?: { readonly id: string };
    readonly pendingPermission?: { readonly id: string; readonly request: unknown };
    readonly status: string;
    readonly transcript: { readonly items: readonly { readonly text?: string }[] };
  } | null;
};

const until = <A>(read: () => A | undefined) =>
  Effect.suspend(() => {
    const value = read();
    return value === undefined ? Effect.fail('not yet' as const) : Effect.succeed(value);
  }).pipe(Effect.retry({ schedule: Schedule.spaced('10 millis'), times: 800 }), Effect.orDie);

/** A Hub with a ready database and a usable mock Provider. */
const hubWith = (
  scenario: string,
  options: {
    readonly params?: string;
    readonly revoked?: string[];
    readonly sync?: HubOptions['sync'];
  } = {},
) =>
  Effect.gen(function* () {
    const home = mkdtempSync(join(tmpdir(), 'hoa-hub-sync-'));
    process.env.HOA_MOCK_ACP_ENTRY = MOCK_ENTRY;
    process.env.HOA_MOCK_ACP_SCENARIO = scenario;
    process.env.HOA_MOCK_ACP_PARAMS = options.params ?? '';
    process.env.HOA_MOCK_ACP_SESSION_COUNT = '8';
    const hub = yield* startHub({
      ...testHubDatabase(),
      harness: {
        closeTimeout: '200 millis',
        mcp: {
          begin: () => Effect.succeed({ abandon: Effect.void, bind: () => Effect.void, params: { mcpServers: [] } }),
          revokeLaunchTarget: () => Effect.void,
          revokeSession: (_target, sessionId) =>
            Effect.sync(() => {
              options.revoked?.push(sessionId);
            }),
        },
      },
      home,
      idleGrace: '30 seconds',
      port: 0,
      secret: 'test-secret',
      sync: { attachmentGrace: '300 millis', ...options.sync },
    });
    yield* hub.awaitStartup;
    const harness = hub.harness!;
    yield* harness.startProvider(TARGET);
    const cwd = join(home, 'workspace');
    mkdirSync(cwd);
    const open = harness.createSession(TARGET, cwd).pipe(
      Effect.map((sessionId): SessionRef => ({ launchTarget: TARGET, sessionId })),
      Effect.orDie,
    );
    return { harness, home, open, port: hub.port };
  });

/** A window: connected under `windowId`, applying every feed it receives and acknowledging unless `hold`. */
const openWindow = (port: number, windowId: string) =>
  Effect.gen(function* () {
    const client = yield* connectTestClient(port, `${testClientQuery()}&windowId=${windowId}`);
    const assembler = makeFeedAssembler();
    const states = new Map<string, { revision: number; state: unknown }>();
    const chunks: FeedChunkFrame[] = [];
    const gaps: FeedChunkFrame[] = [];
    let read = 0;
    let acked = 0;
    let holding = false;
    const key = (feed: FeedRef) => (feed.kind === 'summary' ? 'summary' : feed.sessionId);
    const pump = () => {
      for (; read < client.received.length; read += 1) {
        const message = client.received[read];
        if (message.type === 'feedChunk') {
          const chunk = message as unknown as FeedChunkFrame;
          chunks.push(chunk);
          const update = assembler.accept(chunk);
          if (update._tag === 'Applied') states.set(key(chunk.feed), update);
          if (update._tag === 'Gap') gaps.push(chunk);
        }
      }
      for (; !holding && acked < chunks.length; acked += 1) {
        client.send({ seq: chunks[acked].seq, type: 'feedAck' });
      }
    };
    yield* Effect.sync(pump).pipe(Effect.repeat(Schedule.spaced('5 millis')), Effect.forkScoped);
    return {
      chunks,
      client,
      gaps,
      hold: (value: boolean) => {
        holding = value;
      },
      select: (selected: SessionKey | null) => {
        client.send({ selected, type: 'selection' });
      },
      session: (ref: SessionRef, accept: (state: SessionState) => boolean) =>
        until(() => {
          const state = states.get(ref.sessionId)?.state as SessionState | undefined;
          return state !== undefined && accept(state) ? state : undefined;
        }),
      subscribe: (ref: SessionRef) => {
        client.send({ feed: { kind: 'session', ...ref }, type: 'subscribe' });
      },
      summary: (accept: (state: unknown) => boolean) =>
        until(() => {
          const state = states.get('summary')?.state;
          return state !== undefined && accept(state) ? state : undefined;
        }),
      revision: (ref: SessionRef) => states.get(ref.sessionId)?.revision,
    };
  });

const texts = (state: SessionState) => state.session?.transcript.items.map(item => item.text ?? '').join('|') ?? '';
const waiting = (state: SessionState) => state.session?.pendingPermission !== undefined;

describe('session sync', () => {
  it.live('sends nothing until a window subscribes, then a snapshot and ordered changes to each window', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('cancel-midstream');
      const ref = yield* open;
      const first = yield* openWindow(port, 'window-a');
      const second = yield* openWindow(port, 'window-b');
      const bystander = yield* openWindow(port, 'window-c');
      first.subscribe(ref);
      second.subscribe(ref);
      first.client.send({ feed: { kind: 'summary' }, type: 'subscribe' });
      yield* first.session(ref, state => state.session?.status === 'active');
      harness.setDraft(ref, 'shared');
      yield* second.session(ref, state => state.draft?.text === 'shared' && state.draft.version === 1);

      yield* harness.prompt(ref, 'go').pipe(Effect.forkScoped);
      const streaming = yield* first.session(ref, state => texts(state).length > 'go|'.length);
      yield* second.session(ref, state => texts(state) === texts(streaming));
      yield* first.summary(state => JSON.stringify(state).includes('"running":true'));
      assert.deepStrictEqual(first.gaps, []);
      assert.deepStrictEqual(bystander.chunks, []);
      yield* harness.cancel(ref);
      yield* first.session(ref, state => state.session?.pendingClientRequest === undefined);
    }).pipe(Effect.scoped),
  );

  it.live('delivers every page of a snapshot at one revision, then the changes made meanwhile', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('basic-stream', {
        sync: { feedLimits: { chunkChars: 50, inFlightBytes: 50 } },
      });
      const ref = yield* open;
      harness.setDraft(ref, 'x'.repeat(500));
      const window = yield* openWindow(port, 'window-a');
      window.hold(true);
      window.subscribe(ref);
      yield* until(() => window.chunks[0]);
      harness.setDraft(ref, 'after');
      window.hold(false);
      yield* window.session(ref, state => state.draft?.text === 'after');
      const snapshot = window.chunks.filter(chunk => chunk.payload === 'snapshot');
      assert.isAbove(snapshot.length, 3);
      assert.strictEqual(new Set(snapshot.map(chunk => chunk.revision)).size, 1);
      assert.strictEqual(
        window.chunks.findIndex(chunk => chunk.payload === 'changes'),
        snapshot.length,
      );
      assert.deepStrictEqual(window.gaps, []);
    }).pipe(Effect.scoped),
  );

  it.live('replaces a slow feed’s backlog with a fresh snapshot, and recovers a gap by subscribing again', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('basic-stream', {
        sync: { feedLimits: { backlogBytes: 200, inFlightBytes: 1 } },
      });
      const ref = yield* open;
      const window = yield* openWindow(port, 'window-a');
      window.subscribe(ref);
      yield* window.session(ref, () => true);
      window.hold(true);
      for (let index = 0; index < 20; index += 1) harness.setDraft(ref, `draft ${index} ${'x'.repeat(100)}`);
      window.hold(false);
      yield* window.session(ref, state => state.draft?.text.startsWith('draft 19 ') === true);
      assert.isBelow(window.chunks.length, 8);
      assert.strictEqual(window.chunks.at(-1)?.payload, 'snapshot');

      // A window that lost a revision subscribes again and gets the current state whole.
      const before = window.chunks.length;
      window.subscribe(ref);
      yield* until(() => window.chunks[before]);
      assert.strictEqual(window.chunks[before].payload, 'snapshot');
    }).pipe(Effect.scoped),
  );

  it.live('closes a socket that stops acknowledging', () =>
    Effect.gen(function* () {
      const { open, port } = yield* hubWith('basic-stream', { sync: { feedLimits: { stallMs: 200 } } });
      const ref = yield* open;
      const window = yield* openWindow(port, 'window-a');
      window.hold(true);
      window.subscribe(ref);
      yield* Effect.promise(() => window.client.waitClosed);
    }).pipe(Effect.scoped),
  );
});

describe('attachments', () => {
  it.live('restores a window’s attachments and Selection within the grace period, whatever its old socket does', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission');
      const ref = yield* open;
      const before = yield* openWindow(port, 'window-a');
      before.select(ref);
      before.subscribe(ref);
      yield* harness.prompt(ref, 'go').pipe(Effect.forkScoped);
      const asked = yield* before.session(ref, waiting);
      assert.match(asked.session?.pendingPermission?.id ?? '', /^[\da-f-]{36}$/);

      // The replacement connects first; only then does the old socket close.
      const after = yield* openWindow(port, 'window-a');
      before.client.close();
      const restored = yield* Effect.promise(() => after.client.waitFor(m => m.type === 'windowRestored'));
      assert.deepStrictEqual(restored.selected, ref);
      yield* Effect.sleep('600 millis');
      after.subscribe(ref);
      const still = yield* after.session(ref, waiting);
      assert.strictEqual(still.session?.pendingPermission?.id, asked.session?.pendingPermission?.id);
    }).pipe(Effect.scoped),
  );

  for (const close of ['true', 'hang', undefined]) {
    it.live(`closes an orphan and only it (session/close: ${close ?? 'unsupported'})`, () =>
      Effect.gen(function* () {
        const revoked: string[] = [];
        const { harness, open, port } = yield* hubWith('permission', {
          params: close === undefined ? '' : `close=${close}`,
          revoked,
        });
        const orphan = yield* open;
        const child = yield* open;
        const peer = yield* open;
        harness.linkSubagent(child, orphan);
        const leaving = yield* openWindow(port, 'window-a');
        const staying = yield* openWindow(port, 'window-b');
        leaving.select(orphan);
        // Switching chats keeps the first attachment.
        leaving.select(peer);
        staying.select(peer);
        staying.subscribe(orphan);
        staying.subscribe(peer);
        staying.subscribe(child);
        harness.setDraft(orphan, 'unsent');
        const turn = yield* harness.prompt(orphan, 'go').pipe(Effect.forkScoped);
        yield* harness.prompt(peer, 'go').pipe(Effect.forkScoped);
        yield* staying.session(orphan, waiting);
        yield* staying.session(peer, waiting);

        leaving.client.close();
        const gone = yield* staying.session(orphan, state => state.session === null);
        assert.strictEqual(gone.draft?.text, 'unsent');
        yield* staying.session(child, state => state.session === null);
        // The agent's late answers to the cancelled turn do not bring it back.
        yield* Fiber.await(turn);
        yield* Effect.sleep('400 millis');
        yield* staying.session(orphan, state => state.session === null);
        yield* staying.session(peer, waiting);
        yield* until(() => (revoked.length === 2 ? true : undefined));

        yield* harness.revive(orphan);
      }).pipe(Effect.scoped),
    );
  }

  it.live('cancels a progressing turn of an orphan', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('cancel-midstream');
      const orphan = yield* open;
      const peer = yield* open;
      const leaving = yield* openWindow(port, 'window-a');
      const staying = yield* openWindow(port, 'window-b');
      leaving.select(orphan);
      staying.select(peer);
      staying.subscribe(orphan);
      const turn = yield* harness.prompt(orphan, 'go').pipe(Effect.forkScoped);
      yield* harness.prompt(peer, 'go').pipe(Effect.forkScoped);
      staying.subscribe(peer);
      yield* staying.session(orphan, state => texts(state).length > 'go|'.length);
      leaving.client.close();
      // The mock holds its turn until cancelled: finishing proves the cancel reached the agent.
      yield* Fiber.await(turn);
      yield* staying.session(orphan, state => state.session === null);
      yield* staying.session(peer, state => state.session?.pendingClientRequest === 'prompt');
    }).pipe(Effect.scoped),
  );

  it.live('keeps a tree another window holds through any of its members', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('elicitation');
      const parent = yield* open;
      const child = yield* open;
      harness.linkSubagent(child, parent);
      const one = yield* openWindow(port, 'window-a');
      const two = yield* openWindow(port, 'window-b');
      one.select(parent);
      two.select(child);
      two.subscribe(parent);
      yield* harness.prompt(parent, 'go').pipe(Effect.forkScoped);
      yield* two.session(parent, state => state.session?.pendingElicitation !== undefined);
      one.client.close();
      yield* Effect.sleep('600 millis');
      yield* two.session(parent, state => state.session?.pendingElicitation !== undefined);

      const three = yield* openWindow(port, 'window-c');
      three.subscribe(parent);
      two.client.close();
      yield* three.session(parent, state => state.session === null);
      // The Selection outlives the attachment.
      const back = yield* openWindow(port, 'window-b');
      const restored = yield* Effect.promise(() => back.client.waitFor(m => m.type === 'windowRestored'));
      assert.deepStrictEqual(restored.selected, child);
    }).pipe(Effect.scoped),
  );
});
