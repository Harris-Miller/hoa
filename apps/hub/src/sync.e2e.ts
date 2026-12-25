/**
 * Session sync and attachments at the public seams: a real Hub on localhost, its Harness running the scripted mock ACP
 * agent as a real process, and `/clients` WebSocket windows. `it.live`: real processes, sockets and timers.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { backendHarnessSnapshotAtom, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { addCreatedSession, raisePermission } from '@lib/orchestration/harness/harnessStateTransitions';
import { pendingPermission } from '@lib/orchestration/harness/pendingInteractions';
import { rpcWireLogAtom } from '@lib/orchestration/harness/rpcWireLog';
import { initialSubagentSnapshot } from '@lib/orchestration/harness/subagent';
import { makeFeedAssembler } from '@lib/orchestration/protocol';
import type {
  FeedChunkFrame,
  FeedRef,
  SessionFeedState,
  SessionKey,
  SummaryFeedState,
} from '@lib/orchestration/protocol';
import { Effect, Fiber, Schedule } from 'effect';

import { testHubDatabase } from './databaseTesting.ts';
import { startHub } from './hub.ts';
import type { HubOptions } from './hub.ts';
import { connectTestClient, testClientQuery } from './testing.ts';

const MOCK_ENTRY = join(import.meta.dirname, '../../../libs/mock-acp-agent/src/main.ts');
const TARGET = 'mock-acp';

const until = <A>(read: () => A | undefined) =>
  Effect.suspend(() => {
    const value = read();
    return value === undefined ? Effect.fail('not yet' as const) : Effect.succeed(value);
  }).pipe(Effect.retry({ schedule: Schedule.spaced('10 millis'), times: 800 }), Effect.orDie);

/** A Hub with a ready database and a usable mock Provider. */
const hubWith = (
  scenario: string,
  options: {
    readonly closeTimeout?: '2 seconds';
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
        closeTimeout: options.closeTimeout ?? '200 millis',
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
      Effect.map((sessionId): SessionKey => ({ launchTarget: TARGET, sessionId })),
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
      session: (ref: SessionKey, accept: (state: SessionFeedState) => boolean) =>
        until(() => {
          const state = states.get(ref.sessionId)?.state as SessionFeedState | undefined;
          return state !== undefined && accept(state) ? state : undefined;
        }),
      subscribe: (ref: SessionKey) => {
        client.send({ feed: { kind: 'session', ...ref }, type: 'subscribe' });
      },
      summary: (accept: (state: SummaryFeedState) => boolean) =>
        until(() => {
          const state = states.get('summary')?.state as SummaryFeedState | undefined;
          return state !== undefined && accept(state) ? state : undefined;
        }),
      revision: (ref: SessionKey) => states.get(ref.sessionId)?.revision,
    };
  });

const texts = (state: SessionFeedState) =>
  state.session?.transcript.items.map(item => ('text' in item ? item.text : '')).join('|') ?? '';
const waiting = (state: SessionFeedState) => state.session?.pendingPermission !== undefined;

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
        sync: { feedLimits: { chunkChars: 50, inFlightBytes: 600 } },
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
        sync: { feedLimits: { backlogBytes: 200, inFlightBytes: 600 } },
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

  it.live('keeps the encoded frames in flight on one socket within the cap, escapes and non-ASCII included', () =>
    Effect.gen(function* () {
      const cap = 700;
      const { harness, open, port } = yield* hubWith('basic-stream', { sync: { feedLimits: { inFlightBytes: cap } } });
      const one = yield* open;
      const two = yield* open;
      const text = 'é€😀"\\\n\u0001'.repeat(200);
      harness.setDraft(one, text);
      harness.setDraft(two, text);
      const window = yield* openWindow(port, 'window-a');
      window.hold(true);
      window.subscribe(one);
      window.subscribe(two);
      yield* until(() => window.chunks[0]);
      yield* Effect.sleep('200 millis');
      const inFlight = window.chunks.reduce((sum, chunk) => sum + Buffer.byteLength(JSON.stringify(chunk)), 0);
      assert.isAtMost(inFlight, cap);
      window.hold(false);
      yield* window.session(one, state => state.draft?.text === text);
      yield* window.session(two, state => state.draft?.text === text);
      assert.deepStrictEqual(window.gaps, []);
    }).pipe(Effect.scoped),
  );

  it.live('keeps nothing of a feed nobody follows, and starts it again from the current state', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('basic-stream');
      const ref = yield* open;
      const window = yield* openWindow(port, 'window-a');
      window.subscribe(ref);
      yield* window.session(ref, () => true);
      harness.setDraft(ref, 'one');
      yield* window.session(ref, state => state.draft?.text === 'one');
      assert.strictEqual(window.revision(ref), 2);
      window.client.send({ feed: { kind: 'session', ...ref }, type: 'unsubscribe' });
      window.subscribe(ref);
      // A dropped feed counts its revisions afresh.
      yield* until(() => (window.revision(ref) === 1 ? true : undefined));
      harness.setDraft(ref, 'two');
      yield* window.session(ref, state => state.draft?.text === 'two');
      assert.deepStrictEqual(window.gaps, []);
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

  it.live('keeps a window’s attachments when it reconnects after its socket has gone', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission', { sync: { attachmentGrace: '1 second' } });
      const ref = yield* open;
      const before = yield* openWindow(port, 'window-a');
      before.select(ref);
      before.subscribe(ref);
      yield* harness.prompt(ref, 'go').pipe(Effect.forkScoped);
      yield* before.session(ref, waiting);
      before.client.close();
      yield* Effect.promise(() => before.client.waitClosed);
      // Long enough for the Hub to see the disconnect, well inside the grace period.
      yield* Effect.sleep('100 millis');
      const after = yield* openWindow(port, 'window-a');
      yield* Effect.promise(() => after.client.waitFor(m => m.type === 'windowRestored'));
      yield* Effect.sleep('1200 millis');
      after.subscribe(ref);
      yield* after.session(ref, waiting);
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
        const wire = JSON.stringify(harness.registry.get(rpcWireLogAtom(TARGET)));
        assert.include(wire, '"outcome":"cancelled"');
        assert.include(wire, '"stopReason":"cancelled"');
        yield* Effect.sleep('400 millis');
        yield* staying.session(orphan, state => state.session === null);
        yield* staying.session(peer, waiting);
        yield* until(() => (revoked.length === 2 ? true : undefined));

        yield* harness.revive(orphan);
      }).pipe(Effect.scoped),
    );
  }

  it.live('cancels the elicitation and the turn of an orphan', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('elicitation');
      const orphan = yield* open;
      const window = yield* openWindow(port, 'window-a');
      window.select(orphan);
      window.subscribe(orphan);
      const turn = yield* harness.prompt(orphan, 'go').pipe(Effect.forkScoped);
      yield* window.session(orphan, state => state.session?.pendingElicitation !== undefined);
      window.client.close();
      yield* Fiber.await(turn);
      const wire = JSON.stringify(harness.registry.get(rpcWireLogAtom(TARGET)));
      assert.include(wire, '"action":"cancel"');
      assert.include(wire, '"stopReason":"cancelled"');
    }).pipe(Effect.scoped),
  );

  it.live('lets an expired window’s cleanup finish when it reconnects while the agent close hangs', () =>
    Effect.gen(function* () {
      const revoked: string[] = [];
      const { harness, open, port } = yield* hubWith('permission', {
        closeTimeout: '2 seconds',
        params: 'close=hang',
        revoked,
      });
      const orphan = yield* open;
      const window = yield* openWindow(port, 'window-a');
      window.select(orphan);
      window.subscribe(orphan);
      yield* harness.prompt(orphan, 'go').pipe(Effect.forkScoped);
      yield* window.session(orphan, waiting);
      window.client.close();
      yield* until(() => revoked[0]);
      const back = yield* openWindow(port, 'window-a');
      yield* Effect.promise(() => back.client.waitFor(m => m.type === 'windowRestored'));
      const revive = yield* harness.revive(orphan).pipe(Effect.forkScoped);
      yield* Effect.sleep('300 millis');
      assert.isUndefined(revive.pollUnsafe());
      yield* Fiber.join(revive);
    }).pipe(Effect.scoped),
  );

  it.live('keeps the replacement socket’s Selection over its old socket’s late one', () =>
    Effect.gen(function* () {
      const { open, port } = yield* hubWith('permission');
      const stale = yield* open;
      const shown = yield* open;
      const before = yield* openWindow(port, 'window-a');
      before.subscribe(stale);
      yield* before.session(stale, () => true);
      const after = yield* openWindow(port, 'window-a');
      after.select(shown);
      after.subscribe(shown);
      yield* after.session(shown, () => true);
      before.select(stale);
      // Frames of one socket are handled in order: this snapshot proves the Selection was.
      before.subscribe(shown);
      yield* before.session(shown, () => true);
      const third = yield* openWindow(port, 'window-a');
      const restored = yield* Effect.promise(() => third.client.waitFor(m => m.type === 'windowRestored'));
      assert.deepStrictEqual(restored.selected, shown);
    }).pipe(Effect.scoped),
  );

  it.live('releases a tree mixing native and cross-Provider subagents, and blocks their late updates', () =>
    Effect.gen(function* () {
      const revoked: string[] = [];
      const { harness, home, open } = yield* hubWith('permission', { revoked });
      const parent = yield* open;
      const peer = yield* open;
      const native = { launchTarget: TARGET, sessionId: 'native-child' } as const;
      const spawned = { launchTarget: 'codex-acp', sessionId: 'spawned-grandchild' } as const;
      const peerThere = { launchTarget: 'codex-acp', sessionId: 'codex-peer' } as const;
      for (const ref of [spawned, peerThere]) {
        updateHarnessSnapshot(harness.registry, ref.launchTarget, current =>
          addCreatedSession(current, { cwd: home, result: { sessionId: ref.sessionId } }),
        );
      }
      updateHarnessSnapshot(harness.registry, TARGET, current => ({
        ...current,
        subagents: { [native.sessionId]: initialSubagentSnapshot(native.sessionId, parent.sessionId) },
      }));
      harness.linkSubagent(spawned, native);
      assert.deepStrictEqual(harness.rootOf(spawned), parent);

      yield* harness.releaseTree(parent);
      const answers: string[] = [];
      updateHarnessSnapshot(harness.registry, TARGET, current =>
        raisePermission(
          current,
          pendingPermission({
            request: { options: [], sessionId: native.sessionId, toolCall: { toolCallId: 't' } },
            resolve: response => answers.push(response.outcome.outcome),
            sessionId: native.sessionId,
          }),
        ),
      );
      const here = harness.registry.get(backendHarnessSnapshotAtom(TARGET));
      assert.deepStrictEqual(Object.keys(here.sessions), [peer.sessionId]);
      assert.deepStrictEqual(here.subagents, {});
      assert.deepStrictEqual(answers, ['cancelled']);
      assert.deepStrictEqual(Object.keys(harness.registry.get(backendHarnessSnapshotAtom('codex-acp')).sessions), [
        peerThere.sessionId,
      ]);
      assert.sameMembers(revoked, [parent.sessionId, spawned.sessionId]);
    }).pipe(Effect.scoped),
  );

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

  for (const close of ['true', 'hang', undefined]) {
    it.live(`cancels native background subagents only without a close (session/close: ${close ?? 'unsupported'})`, () =>
      Effect.gen(function* () {
        const { harness, open } = yield* hubWith('permission', {
          params: close === undefined ? '' : `close=${close}`,
        });
        const parent = yield* open;
        // A close only hangs for a prompted Session.
        yield* harness.prompt(parent, 'go').pipe(Effect.forkScoped);
        yield* until(
          () => harness.registry.get(backendHarnessSnapshotAtom(TARGET)).sessions[parent.sessionId]?.pendingPermission,
        );
        const child = (sessionId: string, state: string, capabilities: Record<string, unknown>) => ({
          ...initialSubagentSnapshot(sessionId, parent.sessionId),
          capabilities,
          state: { state },
        });
        updateHarnessSnapshot(harness.registry, TARGET, current => ({
          ...current,
          subagents: {
            busy: child('busy', 'running', { cancel: {} }),
            done: child('done', 'completed', { cancel: {} }),
            ungranted: child('ungranted', 'running', {}),
          },
        }));
        yield* harness.releaseTree(parent);
        const cancelled = harness.registry.get(rpcWireLogAtom(TARGET)).flatMap(entry => {
          const wire = JSON.stringify(entry.message);
          return wire.includes('session/cancel')
            ? ['busy', 'done', 'ungranted'].filter(id => wire.includes(`"${id}"`))
            : [];
        });
        assert.deepStrictEqual(cancelled, close === 'true' ? [] : ['busy']);
      }).pipe(Effect.scoped),
    );
  }

  it.live('marks a Session’s summary row when a native subagent waits on the user', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('basic-stream');
      const ref = yield* open;
      updateHarnessSnapshot(harness.registry, TARGET, current => ({
        ...current,
        subagents: { child: initialSubagentSnapshot('child', ref.sessionId) },
      }));
      const window = yield* openWindow(port, 'window-a');
      window.client.send({ feed: { kind: 'summary' }, type: 'subscribe' });
      const row = (state: SummaryFeedState) => state.providers[TARGET].sessions[ref.sessionId];
      yield* window.summary(state => !row(state)?.needsInput);
      updateHarnessSnapshot(harness.registry, TARGET, current =>
        raisePermission(
          current,
          pendingPermission({
            request: { options: [], sessionId: 'child', toolCall: { toolCallId: 't' } },
            resolve: () => undefined,
            sessionId: 'child',
          }),
        ),
      );
      yield* window.summary(state => row(state)?.needsInput);
    }).pipe(Effect.scoped),
  );
});
