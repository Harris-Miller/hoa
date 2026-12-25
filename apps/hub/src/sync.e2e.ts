/**
 * Session sync and attachments at the public seams: a real Hub on localhost, its Harness running the scripted mock ACP
 * agent as a real process, and `/clients` WebSocket windows. `it.live`: real processes, sockets and timers.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { assert, describe, it } from '@effect/vitest';
import { configOptionIndexAtom } from '@lib/orchestration/harness/backendAtoms';
import { IMAGE_ATTACH_MAX_BYTES_PER } from '@lib/orchestration/harness/composerImageAttachment';
import { backendHarnessSnapshotAtom, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import {
  addCreatedSession,
  answerPermission,
  beginRewind,
  endClientRequest,
  endRewind,
  raisePermission,
} from '@lib/orchestration/harness/harnessStateTransitions';
import { decodeHistoryEntry } from '@lib/orchestration/harness/historyEntry';
import { pendingPermission } from '@lib/orchestration/harness/pendingInteractions';
import { rpcWireLogAtom } from '@lib/orchestration/harness/rpcWireLog';
import { rewindCursorForItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import { initialSubagentSnapshot } from '@lib/orchestration/harness/subagent';
import { makeFeedAssembler, StoreNotReady } from '@lib/orchestration/protocol';
import type {
  FeedChunkFrame,
  FeedRef,
  SessionFeedState,
  SessionKey,
  StoreProject,
  StoreTrackedSession,
  SummaryFeedState,
} from '@lib/orchestration/protocol';
import { Deferred, Effect, Fiber, Option, Redacted, Schedule } from 'effect';
import { TestClock } from 'effect/testing';

import { testHubDatabase } from './databaseTesting.ts';
import { startHub } from './hub.ts';
import type { HubOptions } from './hub.ts';
import { makeSessionSync } from './sync/sessionSync.ts';
import { connectTestClient, registerToken, testClientQuery } from './testing.ts';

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
    readonly localMcp?: boolean;
    readonly revoked?: string[];
    readonly beforeMcpBegin?: () => Effect.Effect<void>;
    readonly beforeMcpBind?: (sessionId: string) => Effect.Effect<void>;
    readonly onMcpAbandon?: () => void;
    readonly beforeRevoke?: (sessionId: string) => Effect.Effect<void>;
    readonly home?: string;
    readonly handoffEnabled?: boolean;
    readonly disabledProvider?: string;
    readonly sync?: HubOptions['sync'];
  } = {},
) =>
  Effect.gen(function* () {
    const home = options.home ?? mkdtempSync(join(tmpdir(), 'hoa-hub-sync-'));
    if (options.disabledProvider !== undefined || (options.localMcp === true && options.handoffEnabled !== false)) {
      writeFileSync(
        join(home, 'settings.json'),
        JSON.stringify({
          appOrchestratedAgentsEnabled: options.localMcp === true && options.handoffEnabled !== false,
          ...(options.disabledProvider === undefined ? {} : { providerEnabled: { [options.disabledProvider]: false } }),
        }),
      );
    }
    process.env.HOA_MOCK_ACP_ENTRY = MOCK_ENTRY;
    process.env.HOA_MOCK_ACP_SCENARIO = scenario;
    process.env.HOA_MOCK_ACP_PARAMS = options.params ?? '';
    process.env.HOA_MOCK_ACP_SESSION_COUNT = '8';
    const hub = yield* startHub({
      ...testHubDatabase(home),
      harness: {
        closeTimeout: options.closeTimeout ?? '200 millis',
        keepAwake: false,
        ...(options.localMcp === true
          ? {}
          : {
              mcp: {
                begin: () =>
                  (options.beforeMcpBegin?.() ?? Effect.void).pipe(
                    Effect.as({
                      abandon: Effect.sync(() => options.onMcpAbandon?.()),
                      bind: (sessionId: string) => options.beforeMcpBind?.(sessionId) ?? Effect.void,
                      params: { mcpServers: [] },
                    }),
                  ),
                revokeLaunchTarget: () => Effect.void,
                revokeSession: (_target, sessionId) =>
                  Effect.sync(() => {
                    options.revoked?.push(sessionId);
                  }).pipe(Effect.andThen(options.beforeRevoke?.(sessionId) ?? Effect.void)),
              },
            }),
      },
      home,
      idleGrace: '30 seconds',
      port: 0,
      profile: 'dev',
      secret: 'test-secret',
      sync: { attachmentGrace: '300 millis', ...options.sync },
    });
    yield* hub.awaitStartup;
    const harness = hub.harness!;
    yield* harness.startProvider(TARGET);
    const cwd = join(home, 'workspace');
    mkdirSync(cwd, { recursive: true });
    const open = harness.createSession(TARGET, cwd).pipe(
      Effect.map((sessionId): SessionKey => ({ launchTarget: TARGET, sessionId })),
      Effect.orDie,
    );
    return { harness, home, open, port: hub.port };
  });

/** A window: connected under `windowId`, applying every feed it receives and acknowledging unless `hold`. */
const openWindow = (port: number, windowId: string, settings = false, appSessionId?: string) =>
  Effect.gen(function* () {
    const client = yield* connectTestClient(port, testClientQuery(appSessionId, windowId, settings));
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
      command: (commandId: string, op: string, input: object) => {
        client.send({ commandId, input, op, type: 'command' });
        return until(() =>
          client.received.find(frame => frame.commandId === commandId && frame.type === 'commandResult'),
        );
      },
      store: <A>(requestId: string, op: string, input: object) => {
        client.send({ input, op, requestId, type: 'store' });
        return until(() => client.received.find(frame => frame.requestId === requestId)).pipe(
          Effect.map(frame => {
            assert.isTrue(frame.ok);
            return frame.value as A;
          }),
        );
      },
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
  it.live('registers Provider-loss cleanup for the Session sync lifetime', () =>
    Effect.gen(function* () {
      const { harness } = yield* hubWith('permission');
      const { onConnectionLost } = harness;
      let active = 0;
      const observed = {
        ...harness,
        onConnectionLost: (listener => {
          active += 1;
          const unsubscribe = onConnectionLost(listener);
          return () => {
            active -= 1;
            unsubscribe();
          };
        }) satisfies typeof onConnectionLost,
      };
      yield* Effect.gen(function* () {
        yield* makeSessionSync(
          observed,
          {},
          () => Effect.fail(new StoreNotReady()),
          () => false,
        );
        assert.strictEqual(active, 1);
      }).pipe(Effect.scoped);
      assert.strictEqual(active, 0);
    }).pipe(Effect.scoped),
  );

  it.live('admits Cancel only from the current socket of an attached window', () =>
    Effect.gen(function* () {
      const { open, port } = yield* hubWith('cancel-midstream');
      const ref = yield* open;
      const original = yield* openWindow(port, 'owner');
      original.select(ref);
      const replacement = yield* openWindow(port, 'owner');
      const bystander = yield* openWindow(port, 'bystander');
      for (const [window, commandId, expected] of [
        [original, 'replaced', 'stale-socket'],
        [bystander, 'detached', 'not-attached'],
        [replacement, 'current', 'ok'],
      ] as const) {
        window.client.send({ commandId, input: ref, op: 'cancel', type: 'command' });
        const result = yield* until(() =>
          window.client.received.find(frame => frame.type === 'commandResult' && frame.commandId === commandId),
        );
        assert.strictEqual(result.status, expected);
        assert.strictEqual(result.cancelled, expected === 'ok' ? false : undefined);
      }
    }),
  );

  it.live('settles a Pending permission once across competing Attached windows', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission');
      const ref = yield* open;
      const first = yield* openWindow(port, 'first');
      const second = yield* openWindow(port, 'second');
      for (const window of [first, second]) {
        window.select(ref);
        window.subscribe(ref);
      }
      yield* harness.prompt(ref, 'go').pipe(Effect.forkScoped);
      const asked = yield* first.session(ref, waiting);
      const pending = asked.session!.pendingPermission!;
      const [{ optionId }] = pending.request.options;
      for (const [window, commandId] of [
        [first, 'first'],
        [second, 'second'],
      ] as const) {
        window.client.send({
          commandId,
          input: { ...ref, interactionId: pending.id, optionId },
          op: 'answerPermission',
          type: 'command',
        });
      }
      const statuses = yield* Effect.forEach([first, second], window =>
        until(() => window.client.received.find(frame => frame.type === 'commandResult')?.status),
      );
      assert.deepStrictEqual(statuses.sort(), ['already-resolved', 'ok']);
      yield* second.session(ref, state => !waiting(state));
    }).pipe(Effect.scoped),
  );

  it.effect('reads Pending replies and Cancel while a settings patch is waiting', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission');
      const ref = yield* open;
      const window = yield* openWindow(port, 'settings-and-permission', true);
      window.select(ref);
      window.subscribe(ref);
      yield* harness.prompt(ref, 'go').pipe(Effect.forkScoped);
      const pending = (yield* window.session(ref, waiting)).session!.pendingPermission!;
      const entered = yield* Deferred.make<undefined>();
      const resume = yield* Deferred.make<undefined>();
      const { patch } = harness.settings;
      Object.assign(harness.settings, {
        patch: ((...args) =>
          Deferred.succeed(entered, undefined).pipe(
            Effect.andThen(Deferred.await(resume)),
            Effect.andThen(patch(...args)),
          )) satisfies typeof patch,
      });
      window.client.send({ patch: { chatWidth: 'wide' }, requestId: 'waiting-patch', type: 'patchSettings' });
      yield* Deferred.await(entered);
      window.client.send({ patch: { unknown: true }, requestId: 'invalid-patch', type: 'patchSettings' });
      assert.strictEqual(
        (yield* window.command('answer', 'answerPermission', {
          ...ref,
          interactionId: pending.id,
          optionId: pending.request.options[0].optionId,
        })).status,
        'ok',
      );
      assert.strictEqual((yield* window.command('cancel', 'cancel', ref)).status, 'ok');
      assert.isFalse(window.client.received.some(frame => frame.type === 'patchSettingsResult'));
      yield* Deferred.succeed(resume, undefined);
      yield* Effect.promise(() => window.client.waitFor(frame => frame.requestId === 'invalid-patch'));
      assert.deepStrictEqual(
        window.client.received.filter(frame => frame.type === 'patchSettingsResult').map(frame => frame.status),
        ['ok', 'invalid'],
      );
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect('reports a cancelled Pending permission as resolved to another attached window', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission');
      const ref = yield* open;
      const first = yield* openWindow(port, 'cancel-permission');
      const second = yield* openWindow(port, 'late-answer');
      first.select(ref);
      second.select(ref);
      second.subscribe(ref);
      yield* harness.prompt(ref, 'go').pipe(Effect.forkScoped);
      const pending = (yield* second.session(ref, waiting)).session!.pendingPermission!;
      const cancelled = yield* first.command('cancel', 'cancel', ref);
      assert.strictEqual(cancelled.status, 'ok');
      assert.isTrue(cancelled.cancelled);
      const reply = yield* second.command('late', 'answerPermission', {
        ...ref,
        interactionId: pending.id,
        optionId: 'allow',
      });
      assert.strictEqual(reply.status, 'already-resolved');
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.live('settles competing elicitation replies, including a window attached through a child', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('elicitation');
      const parent = yield* open;
      const child = yield* open;
      harness.linkSubagent(child, parent);
      const first = yield* openWindow(port, 'elicitation-parent');
      const second = yield* openWindow(port, 'elicitation-child');
      first.select(parent);
      second.select(child);
      second.subscribe(parent);
      yield* harness.prompt(parent, 'go').pipe(Effect.forkScoped);
      const pending = yield* second.session(parent, state => state.session?.pendingElicitation !== undefined);
      first.client.send({
        commandId: 'invalid-elicitation',
        input: {
          ...parent,
          interactionId: pending.session!.pendingElicitation!.id,
          response: { action: 'accept', content: {} },
        },
        op: 'answerElicitation',
        type: 'command',
      });
      assert.strictEqual(
        yield* until(() => first.client.received.find(frame => frame.commandId === 'invalid-elicitation')?.status),
        'refused',
      );
      for (const [index, window] of [first, second].entries()) {
        window.client.send({
          commandId: `elicitation-${index}`,
          input: {
            ...parent,
            interactionId: pending.session!.pendingElicitation!.id,
            response: { action: 'accept', content: { name: 'secret-project-name' } },
          },
          op: 'answerElicitation',
          type: 'command',
        });
      }
      const statuses = yield* Effect.forEach([first, second], (window, index) =>
        until(() => window.client.received.find(frame => frame.commandId === `elicitation-${index}`)?.status),
      );
      assert.deepStrictEqual(statuses.sort(), ['already-resolved', 'ok']);
      const answered = yield* second.session(parent, state => texts(state).includes('Thanks.'));
      const summary = answered.session?.transcript.items.find(item => item.kind === 'elicitation_summary');
      assert.strictEqual(summary?.rows[0]?.value, '••••••');
      assert.notInclude(JSON.stringify(answered), 'secret-project-name');
    }).pipe(Effect.scoped),
  );

  it.live('replays a persisted session in a fresh Hub, restarts its selected Provider, then deletes locally', () =>
    Effect.gen(function* () {
      const home = mkdtempSync(join(tmpdir(), 'hoa-hub-reactivate-'));
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      yield* Effect.gen(function* () {
        const { port } = yield* hubWith('load-history', { home, params: 'rewind=true' });
        const window = yield* openWindow(port, 'import-before-restart');
        window.client.send({
          commandId: 'import',
          input: { ...ref, cwd: join(home, 'workspace') },
          op: 'importSession',
          type: 'command',
        });
        assert.strictEqual(
          yield* until(() => window.client.received.find(frame => frame.commandId === 'import')?.status),
          'ok',
        );
      }).pipe(Effect.scoped);
      const { harness, port } = yield* hubWith('load-history', { home, params: 'rewind=true' });
      const window = yield* openWindow(port, 'activate-after-restart');
      const command = (op: string, input = ref) => {
        window.client.send({ commandId: op, input, op, type: 'command' });
        return until(() => window.client.received.find(frame => frame.commandId === op)?.status);
      };
      window.subscribe(ref);
      assert.strictEqual(yield* command('activate'), 'ok');
      yield* window.session(ref, state => texts(state).includes('Four.'));
      window.client.send({
        commandId: 'draft',
        input: { ...ref, text: 'keep this', version: 0 },
        op: 'replaceDraft',
        type: 'command',
      });
      yield* window.session(ref, state => state.draft?.text === 'keep this');
      assert.strictEqual(yield* command('restartProvider'), 'ok');
      yield* window.session(ref, state => state.session?.status === 'active' && state.draft?.text === 'keep this');
      updateHarnessSnapshot(harness.registry, TARGET, snapshot => {
        const [refusal, next] = beginRewind(snapshot, ref.sessionId, 'test-rewind');
        assert.isUndefined(refusal);
        return next;
      });
      assert.strictEqual(yield* command('deleteSession'), 'refused');
      updateHarnessSnapshot(harness.registry, TARGET, snapshot => endRewind(snapshot, ref.sessionId, 'test-rewind'));
      window.client.send({ commandId: 'delete-settled', input: ref, op: 'deleteSession', type: 'command' });
      assert.strictEqual(
        yield* until(() => window.client.received.find(frame => frame.commandId === 'delete-settled')?.status),
        'ok',
      );
      yield* window.session(ref, state => state.session === null && state.draft === null);
      assert.strictEqual(yield* command('cancel'), 'not-attached');
      window.client.send({
        input: { launchTarget: TARGET },
        op: 'listTrackedSessions',
        requestId: 'after-delete',
        type: 'store',
      });
      const tracked = yield* until(() => window.client.received.find(frame => frame.requestId === 'after-delete'));
      assert.deepStrictEqual(tracked.value, []);
    }).pipe(Effect.scoped),
  );

  it.live('releases a stale Bound session on a full reload so First Send can create another', () =>
    Effect.gen(function* () {
      const { home, port } = yield* hubWith('permission');
      const first = yield* openWindow(port, 'reload-bound', false, 'old-app');
      const bound = yield* first.command('bind', 'bindSession', { cwd: home, launchTarget: TARGET });
      assert.strictEqual(bound.status, 'ok');
      const replacement = yield* openWindow(port, 'reload-bound', false, 'new-app');
      yield* Effect.promise(() => replacement.client.waitFor(frame => frame.type === 'windowRestored'));
      const sent = yield* replacement.command('first', 'firstSend', {
        cwd: home,
        launchTarget: TARGET,
        text: 'fresh turn',
      });
      assert.strictEqual(sent.status, 'accepted');
      assert.notDeepEqual(sent.session, bound.session);
      const receipt = yield* replacement.command('receipt', 'getFirstSendReceipt', { attemptedCommandId: 'first' });
      assert.strictEqual(receipt.status, 'accepted');
      assert.deepStrictEqual(receipt.session, sent.session);
    }).pipe(Effect.scoped),
  );

  for (const selectAnother of [false, true]) {
    it.live(
      selectAnother
        ? 'honors an in-flight activation over First Send receipt recovery'
        : 'navigates a reloaded window after First Send without a receipt request',
      () =>
        Effect.gen(function* () {
          const { harness, home, port } = yield* hubWith(selectAnother ? 'load-history' : 'permission', {
            sync: { attachmentGrace: '30 seconds' },
          });
          const configuring = Deferred.makeUnsafe<undefined>();
          const continueSend = Deferred.makeUnsafe<undefined>();
          const activating = Deferred.makeUnsafe<undefined>();
          const continueActivation = Deferred.makeUnsafe<undefined>();
          const { activate, configureNewSession } = harness;
          Object.assign(harness, {
            activate: ((...args) =>
              Deferred.succeed(activating, undefined).pipe(
                Effect.andThen(Deferred.await(continueActivation)),
                Effect.andThen(activate(...args)),
              )) satisfies typeof activate,
            configureNewSession: ((ref, config, stillCurrent) =>
              Deferred.succeed(configuring, undefined).pipe(
                Effect.andThen(Deferred.await(continueSend)),
                Effect.andThen(configureNewSession(ref, config, stillCurrent)),
              )) satisfies typeof configureNewSession,
          });
          const first = yield* openWindow(port, 'first-send-navigation', false, 'old-app');
          first.client.send({
            commandId: 'first',
            input: { cwd: join(home, 'workspace'), launchTarget: TARGET, text: 'Go' },
            op: 'firstSend',
            type: 'command',
          });
          yield* Deferred.await(configuring);
          first.client.close();
          const replacement = yield* openWindow(
            port,
            'first-send-navigation',
            false,
            selectAnother ? 'old-app' : 'new-app',
          );
          yield* Effect.promise(() => replacement.client.waitFor(frame => frame.type === 'windowRestored'));
          if (!selectAnother) {
            yield* Deferred.succeed(continueSend, undefined);
            const changed = yield* Effect.promise(() =>
              replacement.client.waitFor(frame => frame.type === 'selectionChanged'),
            );
            const ref = changed.selected as SessionKey;
            replacement.subscribe(ref);
            yield* replacement.session(ref, waiting);
            return;
          }
          const other = { launchTarget: TARGET, sessionId: 'history-session-1' } as const;
          yield* replacement.store('track-other', 'createTrackedSession', {
            launchTarget: TARGET,
            membership: { _tag: 'projectless' },
            origin: 'imported',
            record: { cwd: join(home, 'workspace'), sessionId: other.sessionId },
          });
          const activation = yield* replacement.command('activate-other', 'activate', other).pipe(Effect.forkScoped);
          yield* Deferred.await(activating);
          yield* Deferred.succeed(continueSend, undefined);
          const receipt = yield* replacement.command('receipt', 'getFirstSendReceipt', { attemptedCommandId: 'first' });
          assert.strictEqual(receipt.status, 'accepted');
          assert.exists(receipt.session);
          assert.deepStrictEqual(
            replacement.client.received.filter(frame => frame.type === 'selectionChanged').map(frame => frame.selected),
            [other],
          );
          yield* Deferred.succeed(continueActivation, undefined);
          assert.strictEqual((yield* Fiber.join(activation)).status, 'ok');
          const changed = yield* Effect.promise(() =>
            replacement.client.waitFor(frame => frame.type === 'selectionChanged'),
          );
          assert.deepStrictEqual(changed.selected, other);
        }).pipe(Effect.scoped),
    );
  }

  it.live('recovers an unreported Bound slot across reconnect and keeps a refused First Send retryable', () =>
    Effect.gen(function* () {
      const { home, port } = yield* hubWith('permission', { params: 'config=true,refusedConfigOption=mode' });
      const old = yield* openWindow(port, 'lost-bind', false, 'same-app');
      const input = { cwd: join(home, 'workspace'), launchTarget: TARGET };
      const lost = yield* old.command('bind', 'bindSession', input);
      assert.strictEqual(lost.status, 'ok');
      old.client.close();
      yield* Effect.promise(() => old.client.waitClosed);

      const window = yield* openWindow(port, 'lost-bind', false, 'same-app');
      const first = { ...input, text: 'Retry after changing settings' };
      const refused = yield* window.command('refused', 'firstSend', { ...first, config: { mode: 'build' } });
      assert.strictEqual(refused.status, 'refused');
      assert.exists(refused.session);
      assert.notDeepEqual(refused.session, lost.session);
      const accepted = yield* window.command('retry', 'firstSend', {
        ...first,
        boundSessionId: (refused.session as SessionKey).sessionId,
      });
      assert.strictEqual(accepted.status, 'accepted');
      assert.deepStrictEqual(accepted.session, refused.session);
    }).pipe(Effect.scoped),
  );

  it.live('keeps materialized First Send image failure and its draft available after reconnect', () =>
    Effect.gen(function* () {
      const { home, port } = yield* hubWith('permission', { params: 'images=true' });
      const cwd = join(home, 'workspace');
      const window = yield* openWindow(port, 'first-send-image');
      const bound = yield* window.command('bind', 'bindSession', { cwd, launchTarget: TARGET });
      assert.strictEqual(bound.status, 'ok');
      const ref = bound.session as SessionKey;
      const image = { id: 'image', mimeType: 'image/png', name: 'missing.png', uri: join(home, 'missing.png') };
      const failure = yield* window.command('first', 'firstSend', {
        attachments: [image],
        boundSessionId: ref.sessionId,
        cwd,
        launchTarget: TARGET,
        text: 'Keep draft',
      });
      assert.strictEqual(failure.status, 'image-failed');
      assert.deepStrictEqual(failure.session, ref);
      const selected = yield* Effect.promise(() => window.client.waitFor(frame => frame.type === 'selectionChanged'));
      assert.deepStrictEqual(selected.selected, ref);
      window.client.close();
      const replacement = yield* openWindow(port, 'first-send-image');
      const receipt = yield* replacement.command('receipt', 'getFirstSendReceipt', { attemptedCommandId: 'first' });
      assert.strictEqual(receipt.status, 'image-failed');
      assert.deepStrictEqual(receipt.session, ref);
      replacement.subscribe(ref);
      const state = yield* replacement.session(ref, value => value.draft?.text === 'Keep draft');
      assert.deepStrictEqual(state.draft?.attachments, [image]);
      assert.strictEqual(state.draft?.version, receipt.draftVersion);
      const edited = yield* replacement.command('remove-image', 'replaceDraft', {
        ...ref,
        attachments: [],
        text: 'Keep draft',
        version: state.draft!.version,
      });
      assert.strictEqual(edited.status, 'ok');
      const retry = yield* replacement.command('retry', 'send', { ...ref, version: edited.draftVersion as number });
      assert.strictEqual(retry.status, 'accepted');
    }).pipe(Effect.scoped),
  );

  it.live('keeps the live Session when its current folder disappears before a directory edit', () =>
    Effect.gen(function* () {
      const { harness, home, port } = yield* hubWith('load-history');
      updateHarnessSnapshot(harness.registry, TARGET, snapshot => ({
        ...snapshot,
        agentCapabilities: { ...snapshot.agentCapabilities, sessionAdditionalDirectories: true },
      }));
      const window = yield* openWindow(port, 'missing-live-folder');
      const cwd = join(home, 'workspace');
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      yield* window.store('track', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'imported',
        record: { cwd, sessionId: ref.sessionId },
      });
      assert.strictEqual((yield* window.command('activate', 'activate', ref)).status, 'ok');
      window.subscribe(ref);
      yield* window.session(ref, state => state.session?.status === 'active');
      rmdirSync(cwd);
      const refusal = yield* window.command('edit', 'applyDirectories', { ...ref, directories: [join(home, 'extra')] });
      assert.strictEqual(refusal.status, 'refused');
      assert.strictEqual(refusal.directoryRefusal, 'missing-folder');
      const stillLive = yield* window.session(ref, state => state.session?.status === 'active');
      assert.isUndefined(stillLive.session?.additionalDirectories);
    }).pipe(Effect.scoped),
  );

  it.live('applies Additional directories and archive actions from an unselected History row', () =>
    Effect.gen(function* () {
      const { home, port } = yield* hubWith('permission');
      const owner = yield* openWindow(port, 'owner');
      const sent = yield* owner.command('first', 'firstSend', {
        cwd: home,
        launchTarget: TARGET,
        text: 'go',
      });
      assert.strictEqual(sent.status, 'accepted');
      const ref = sent.session as SessionKey;
      owner.subscribe(ref);
      yield* owner.session(ref, waiting);
      yield* owner.command('cancel', 'cancel', ref);
      yield* owner.session(ref, state => state.session?.pendingClientRequest === undefined);
      yield* owner.command('snooze', 'snooze', ref);

      const peer = yield* openWindow(port, 'history');
      const extra = join(home, 'extra');
      const edit = yield* peer.command('directories', 'applyDirectories', {
        ...ref,
        directories: [home, extra, extra],
      });
      assert.strictEqual(edit.status, 'ok');
      assert.strictEqual(edit.directoryCount, 1);
      const rows = yield* peer.store<readonly StoreTrackedSession[]>('after-directories', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      assert.deepStrictEqual(
        decodeHistoryEntry(rows.find(row => row.sessionId === ref.sessionId)!.payload).additionalDirectories,
        [extra],
      );
      const archived = yield* peer.command('archive', 'archiveSession', ref);
      assert.strictEqual(archived.status, 'ok');
      const unarchived = yield* peer.command('unarchive', 'unarchiveSession', ref);
      assert.strictEqual(unarchived.status, 'ok');
      assert.isFalse(peer.client.received.some(frame => frame.type === 'selectionChanged'));
    }).pipe(Effect.scoped),
  );

  it.live('acknowledges the committed draft version and refuses to restore over a newer edit', () =>
    Effect.gen(function* () {
      const { open, port } = yield* hubWith('permission');
      const ref = yield* open;
      const first = yield* openWindow(port, 'first');
      const second = yield* openWindow(port, 'second');
      for (const window of [first, second]) {
        window.select(ref);
        window.subscribe(ref);
        yield* window.session(ref, state => state.session?.status === 'active');
      }

      const edit = yield* first.command('edit', 'replaceDraft', { ...ref, text: 'first draft', version: 0 });
      assert.strictEqual(edit.draftVersion, 1);
      const newer = yield* second.command('newer', 'replaceDraft', { ...ref, text: 'newer draft', version: 0 });
      assert.strictEqual(newer.draftVersion, 2);
      const staleRestore = yield* first.command('restore', 'replaceDraft', {
        ...ref,
        text: 'attempted prompt',
        version: 1,
        requireExactVersion: true,
      });
      assert.strictEqual(staleRestore.status, 'refused');
      yield* first.session(ref, state => state.draft?.text === 'newer draft');
      const restore = yield* first.command('restore-current', 'replaceDraft', {
        ...ref,
        text: 'attempted prompt',
        version: 2,
        requireExactVersion: true,
      });
      assert.strictEqual(restore.draftVersion, 3);
      yield* second.session(ref, state => state.draft?.text === 'attempted prompt');
    }).pipe(Effect.scoped),
  );

  it.live('accepts one Send per shared draft version and refuses edits from before consumption', () =>
    Effect.gen(function* () {
      const { open, port } = yield* hubWith('permission');
      const ref = yield* open;
      const first = yield* openWindow(port, 'first');
      const second = yield* openWindow(port, 'second');
      const command = (window: typeof first, commandId: string, op: string, input: object) => {
        window.client.send({ commandId, input: { ...ref, ...input }, op, type: 'command' });
        return until(() => window.client.received.find(frame => frame.commandId === commandId)?.status);
      };
      for (const window of [first, second]) {
        window.select(ref);
        window.subscribe(ref);
      }
      assert.strictEqual(yield* command(first, 'edit', 'replaceDraft', { text: 'one turn', version: 0 }), 'ok');
      const { draft } = yield* second.session(ref, state => state.draft?.text === 'one turn');
      const outcomes = yield* Effect.all(
        [
          command(first, 'send-a', 'send', { version: draft!.version }),
          command(second, 'send-b', 'send', { version: draft!.version }),
        ],
        { concurrency: 'unbounded' },
      );
      assert.deepStrictEqual(outcomes.sort(), ['accepted', 'already-accepted']);
      assert.strictEqual(
        yield* command(second, 'late', 'replaceDraft', { text: 'stale', version: draft!.version }),
        'refused',
      );
      const state = yield* second.session(ref, waiting);
      assert.strictEqual(state.draft?.text, '');
      assert.strictEqual(state.session?.transcript.items.filter(item => item.kind === 'user_message').length, 1);
    }).pipe(Effect.scoped),
  );

  it.live('retains the submitted draft when an embedded path image cannot be read', () =>
    Effect.gen(function* () {
      const { home, open, port } = yield* hubWith('permission', { params: 'images=true' });
      const ref = yield* open;
      const window = yield* openWindow(port, 'owner');
      window.select(ref);
      window.subscribe(ref);
      const attachment = { id: 'image', mimeType: 'image/png', name: 'missing.png', uri: join(home, 'missing.png') };
      window.client.send({
        commandId: 'edit',
        input: { ...ref, attachments: [attachment], text: 'describe', version: 0 },
        op: 'replaceDraft',
        type: 'command',
      });
      const { draft } = yield* window.session(ref, state => state.draft?.text === 'describe');
      assert.deepStrictEqual(draft?.attachments, [attachment]);
      window.client.send({
        commandId: 'send',
        input: { ...ref, version: draft!.version },
        op: 'send',
        type: 'command',
      });
      assert.strictEqual(
        yield* until(() => window.client.received.find(frame => frame.commandId === 'send')?.status),
        'image-failed',
      );
      const state = yield* window.session(ref, current => current.draft?.version === draft!.version);
      assert.deepStrictEqual(state.draft, draft);
      assert.strictEqual(state.session?.transcript.items.length, 0);
    }).pipe(Effect.scoped),
  );

  it.effect.each(['list imports', 'patch settings'])('routes fallback Attention after %s', action =>
    Effect.gen(function* () {
      const { harness, home, open, port } = yield* hubWith('permission');
      const ref = yield* open;
      const sender = yield* openWindow(port, 'sender');
      const earlier = yield* openWindow(port, 'earlier', action === 'patch settings');
      const latest = yield* openWindow(port, 'latest');
      for (const window of [sender, earlier, latest]) {
        window.select(ref);
        window.subscribe(ref);
      }
      sender.client.send({
        commandId: 'draft',
        input: { ...ref, text: 'go', version: 0 },
        op: 'replaceDraft',
        type: 'command',
      });
      const { draft } = yield* sender.session(ref, state => state.draft?.text === 'go');
      sender.client.send({
        commandId: 'send',
        input: { ...ref, version: draft!.version },
        op: 'send',
        type: 'command',
      });
      const state = yield* latest.session(ref, waiting);
      assert.isDefined(state.session!.pendingPermission);
      sender.client.close();
      yield* Effect.promise(() => sender.client.waitClosed);
      yield* Effect.sleep('650 millis');
      const resumed = yield* openWindow(port, 'sender');
      if (action === 'patch settings') {
        earlier.client.send({ patch: { chatWidth: 'wide' }, requestId: 'patch', type: 'patchSettings' });
        const result = yield* until(() => earlier.client.received.find(frame => frame.requestId === 'patch'));
        assert.strictEqual(result.status, 'ok');
      } else {
        yield* earlier.command('imports', 'listImportSessions', { cwd: join(home, 'workspace'), launchTarget: TARGET });
      }
      const pending = harness.registry.get(backendHarnessSnapshotAtom(TARGET)).sessions[ref.sessionId]
        .pendingPermission!;
      pending.resolve({ outcome: { optionId: 'allow', outcome: 'selected' } });
      updateHarnessSnapshot(harness.registry, TARGET, snapshot => {
        return answerPermission(snapshot, ref.sessionId, pending);
      });
      const attention = yield* until(() =>
        earlier.client.received.find(
          frame => frame.type === 'attention' && (frame.event as { kind: string }).kind === 'turn-ended',
        ),
      );
      assert.deepStrictEqual(attention.event, { ...ref, kind: 'turn-ended', stopReason: 'end_turn' });
      assert.isFalse(latest.client.received.some(frame => frame.type === 'attention'));
      assert.isFalse(resumed.client.received.some(frame => frame.type === 'attention'));
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect('persists Provider disable and enable before changing its runtime in the isolated Dev Hub', () =>
    Effect.gen(function* () {
      const { home, port } = yield* hubWith('permission');
      const settings = join(home, 'settings.json');
      writeFileSync(settings, '{"providerEnabled":{},"future":42}\n');
      const window = yield* openWindow(port, 'provider-window');
      const draft = { cwd: join(home, 'workspace'), launchTarget: TARGET };
      const bound = yield* window.command('bind-before-disable', 'bindSession', draft);
      assert.strictEqual(bound.status, 'ok');
      window.client.send({ feed: { kind: 'summary' }, type: 'subscribe' });
      window.client.send({
        commandId: 'disable',
        input: { launchTarget: TARGET },
        op: 'disableProvider',
        type: 'command',
      });
      assert.strictEqual(
        yield* until(() => window.client.received.find(frame => frame.commandId === 'disable')?.status),
        'ok',
      );
      yield* window.summary(state => state.providers[TARGET].desired === 'stopped');
      assert.deepStrictEqual(JSON.parse(readFileSync(settings, 'utf8')), {
        providerEnabled: { [TARGET]: false },
        future: 42,
      });
      window.client.send({
        commandId: 'enable',
        input: { launchTarget: TARGET },
        op: 'enableProvider',
        type: 'command',
      });
      assert.strictEqual(
        yield* until(() => window.client.received.find(frame => frame.commandId === 'enable')?.status),
        'ok',
      );
      yield* window.summary(state => state.providers[TARGET].desired === 'running');
      assert.strictEqual((yield* window.command('bind-after-enable', 'bindSession', draft)).status, 'ok');
      assert.deepStrictEqual(JSON.parse(readFileSync(settings, 'utf8')), {
        providerEnabled: { [TARGET]: true },
        future: 42,
      });
      writeFileSync(settings, '{bad json');
      assert.strictEqual(
        (yield* window.command('disable-with-invalid-settings', 'disableProvider', { launchTarget: TARGET })).status,
        'failed',
      );
      yield* window.summary(state => state.providers[TARGET].desired === 'running');
      const other = yield* openWindow(port, 'provider-after-failed-disable');
      assert.strictEqual((yield* other.command('bind-after-failed-disable', 'bindSession', draft)).status, 'ok');
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect('retries a transient Provider launch failure and keeps a queued restart after Window reload', () =>
    Effect.gen(function* () {
      const { harness, home, port } = yield* hubWith('permission');
      const entry = join(home, 'retry-mock.mjs');
      const releaseRetry = join(home, 'release-retry');
      writeFileSync(
        entry,
        `import { existsSync, writeFileSync } from 'node:fs';
const marker = ${JSON.stringify(join(home, 'failed-once'))};
if (!existsSync(marker)) {
  writeFileSync(marker, '');
  process.exit(1);
}
while (!existsSync(${JSON.stringify(releaseRetry)})) {
  await new Promise(resolve => setTimeout(resolve, 10));
}
await import(${JSON.stringify(pathToFileURL(MOCK_ENTRY).href)});`,
      );
      process.env.HOA_MOCK_ACP_ENTRY = entry;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          process.env.HOA_MOCK_ACP_ENTRY = MOCK_ENTRY;
        }),
      );
      const old = yield* openWindow(port, 'reloading-provider');
      const input = { launchTarget: TARGET };
      const first = old.command('first-restart', 'restartProvider', input);
      yield* until(() =>
        harness.registry.get(backendHarnessSnapshotAtom(TARGET)).phase === 'error' ? true : undefined,
      );
      const second = old.command('queued-restart', 'restartProvider', input);
      const preference = old.command('queued-disable', 'disableProvider', input);
      yield* registerToken(old.client, 'commands-admitted');
      const replacement = yield* openWindow(port, 'reloading-provider');
      yield* Effect.promise(() => replacement.client.waitFor(frame => frame.type === 'windowRestored'));
      writeFileSync(releaseRetry, '');
      assert.strictEqual((yield* first).status, 'ok');
      assert.strictEqual((yield* second).status, 'ok');
      assert.strictEqual((yield* preference).status, 'stale-socket');
      assert.isUndefined(harness.settings.current().providerEnabled?.[TARGET]);
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.live('refuses First Send from a lost Bound slot while preserving its replacement', () =>
    Effect.gen(function* () {
      const { harness, home, port } = yield* hubWith('permission', { params: 'config=true' });
      const window = yield* openWindow(port, 'lost-first-send');
      const input = { cwd: join(home, 'workspace'), launchTarget: TARGET };
      const bound = yield* window.command('bind', 'bindSession', input);
      assert.strictEqual(bound.status, 'ok');
      const reachedConfig = Deferred.makeUnsafe<undefined>();
      const continueConfig = Deferred.makeUnsafe<undefined>();
      const { configureNewSession } = harness;
      Object.assign(harness, {
        configureNewSession: ((...args) =>
          Deferred.succeed(reachedConfig, undefined).pipe(
            Effect.andThen(Deferred.await(continueConfig)),
            Effect.andThen(configureNewSession(...args)),
          )) satisfies typeof configureNewSession,
      });
      const oldSend = yield* window
        .command('old-send', 'firstSend', {
          ...input,
          boundSessionId: (bound.session as SessionKey).sessionId,
          config: { model: 'other-model' },
          text: 'old',
        })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(reachedConfig);
      assert.strictEqual(
        (yield* window.command('stop-provider', 'disableProvider', { launchTarget: TARGET })).status,
        'ok',
      );
      assert.strictEqual(
        (yield* window.command('start-provider', 'enableProvider', { launchTarget: TARGET })).status,
        'ok',
      );
      const rebound = yield* window.command('rebind', 'bindSession', input);
      assert.strictEqual(rebound.status, 'ok');
      yield* Deferred.succeed(continueConfig, undefined);
      assert.strictEqual((yield* Fiber.join(oldSend)).status, 'refused');
      const id = (rebound.session as SessionKey).sessionId;
      const fresh = yield* window.command('fresh-send', 'firstSend', { ...input, boundSessionId: id, text: 'fresh' });
      assert.strictEqual(fresh.status, 'accepted');
      const ref: SessionKey = { launchTarget: TARGET, sessionId: id };
      window.subscribe(ref);
      yield* window.session(ref, waiting);
      const rows = yield* window.store<readonly StoreTrackedSession[]>('read', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      assert.deepStrictEqual(
        rows.map(row => [row.sessionId, decodeHistoryEntry(row.payload).configValues]),
        [[id, { model: 'mock-model' }]],
      );
    }).pipe(Effect.scoped),
  );

  it.live('requires a new Bind when First Send changes its system prompt and uses the latest Workspace file', () =>
    Effect.gen(function* () {
      const { home, port } = yield* hubWith('permission', { params: 'systemPrompt=true' });
      const window = yield* openWindow(port, 'stale-bind-inputs');
      const cwd = join(home, 'workspace');
      const dirs = [join(home, 'one'), join(home, 'two')];
      const input = {
        additionalDirectories: dirs,
        cwd,
        launchTarget: TARGET,
        systemPrompt: { name: 'Test instructions', text: 'Test text' },
        workspaceFile: join(home, 'project.code-workspace'),
      };
      const bound = yield* window.command('bind', 'bindSession', input);
      assert.strictEqual(bound.status, 'ok');
      const { sessionId: boundSessionId } = bound.session as SessionKey;
      const first = { ...input, boundSessionId, text: 'first prompt' };
      assert.strictEqual(
        (yield* window.command('without-prompt', 'firstSend', { ...first, systemPrompt: undefined })).status,
        'refused',
      );
      assert.strictEqual(
        (yield* window.command('without-dirs', 'firstSend', { ...first, additionalDirectories: [] })).status,
        'refused',
      );
      const workspaceFile = join(home, 'other.code-workspace');
      const ref = bound.session as SessionKey;
      window.subscribe(ref);
      yield* window.session(ref, state => state.session?.workspaceFile === input.workspaceFile);
      assert.strictEqual(
        (yield* window.command('change-workspace', 'setBoundWorkspaceFile', { ...ref, workspaceFile })).status,
        'ok',
      );
      yield* window.session(ref, state => state.session?.workspaceFile === workspaceFile);
      assert.strictEqual((yield* window.command('clear-workspace', 'setBoundWorkspaceFile', ref)).status, 'ok');
      yield* window.session(ref, state => state.session !== null && state.session.workspaceFile === undefined);
      const sent = yield* window.command('same-bind', 'firstSend', {
        ...first,
        additionalDirectories: [dirs[1], dirs[0], dirs[0]],
        workspaceFile,
      });
      assert.strictEqual(sent.status, 'accepted');
      assert.strictEqual((sent.session as SessionKey).sessionId, boundSessionId);
      const state = yield* window.session(ref, waiting);
      assert.strictEqual(state.session?.workspaceFile, workspaceFile);
    }).pipe(Effect.scoped),
  );

  it.effect('persists First Send Recommended values and keeps archive on ACP refusal', () =>
    Effect.gen(function* () {
      const { harness, home, port } = yield* hubWith('permission', {
        params: 'config=true,recommended=true,systemPrompt=true',
      });
      const cwd = join(home, 'workspace');
      const window = yield* openWindow(port, 'first-send');
      const systemPrompt = { name: 'Test instructions', text: '  Use this exact text.  ' };
      const result = yield* window.command('first', 'firstSend', {
        config: { mode: 'build' },
        cwd,
        launchTarget: TARGET,
        systemPrompt,
        text: 'first prompt',
      });
      assert.strictEqual(result.status, 'accepted');
      const ref = result.session as SessionKey;
      window.subscribe(ref);
      yield* window.session(ref, waiting);
      const read = (id: string) =>
        window
          .store<readonly StoreTrackedSession[]>(id, 'listTrackedSessions', { launchTarget: TARGET })
          .pipe(Effect.map(rows => decodeHistoryEntry(rows.find(row => row.sessionId === ref.sessionId)!.payload)));
      const first = yield* read('tracked');
      assert.deepStrictEqual(first.configValues, { model: 'other-model' });
      assert.deepStrictEqual(first.systemPrompt, systemPrompt);
      assert.isTrue(
        harness.registry
          .get(rpcWireLogAtom(TARGET))
          .some(entry => entry.direction === 'out' && JSON.stringify(entry.message).includes('"systemPrompt":')),
      );
      assert.strictEqual((yield* window.command('cancel-first', 'cancel', ref)).status, 'ok');
      yield* window.session(ref, state => state.session?.pendingClientRequest === undefined);
      assert.strictEqual(
        (yield* window.command('change-model', 'setConfig', {
          ...ref,
          change: { configId: 'model', type: 'select', value: 'mock-model' },
        })).status,
        'ok',
      );
      assert.deepStrictEqual((yield* read('after-edit')).configValues, { model: 'other-model' });
      const nextBind = yield* window.command('next-bind', 'bindSession', { cwd, launchTarget: TARGET });
      assert.strictEqual(nextBind.status, 'ok');

      // Mock ACP does not implement either AIR method. Advertise them to exercise the RPC failure paths.
      updateHarnessSnapshot(harness.registry, TARGET, current => ({
        ...current,
        agentCapabilities: { ...current.agentCapabilities, sessionArchive: true, sessionRename: true },
      }));
      assert.strictEqual(
        (yield* window.command('rename-first', 'renameSession', { ...ref, title: 'Refused' })).status,
        'failed',
      );
      assert.strictEqual((yield* read('after-rename')).title, first.title);
      assert.strictEqual((yield* window.command('archive-first', 'archiveSession', ref)).status, 'failed');
      assert.isTrue((yield* read('after-archive')).archived);
      assert.isTrue(window.client.received.some(frame => frame.type === 'selectionChanged' && frame.selected === null));
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect('continues First Send when a usable Provider rejects a Recommended option', () =>
    Effect.gen(function* () {
      const { home, port } = yield* hubWith('permission', {
        params: 'config=true,recommended=true,refusedConfigOption=mode',
      });
      const window = yield* openWindow(port, 'recommended-refusal');
      const reply = yield* window.command('first', 'firstSend', {
        cwd: join(home, 'workspace'),
        launchTarget: TARGET,
        text: 'Send with available settings',
      });
      assert.strictEqual(reply.status, 'accepted');
      const ref = reply.session as SessionKey;
      window.subscribe(ref);
      const state = yield* window.session(ref, waiting);
      assert.isTrue(
        state.session?.configuration?.some(option => option.id === 'mode' && option.currentValue === 'plan'),
      );
      assert.include(texts(state), 'Send with available settings');
      yield* window.command('cancel-first', 'cancel', ref);
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.live('closes archived Project Sessions in the Hub once, including an activation already in flight', () =>
    Effect.gen(function* () {
      const { harness, home, open, port } = yield* hubWith('load-history', {
        sync: { attachmentGrace: '30 seconds' },
      });
      const cwd = join(home, 'workspace');
      const archiver = yield* openWindow(port, 'archiver');
      const observer = yield* openWindow(port, 'observer');
      const project = yield* archiver.store<StoreProject>('project', 'createProject', {
        _tag: 'directory',
        additionalDirectories: [],
        cwd,
        name: 'Archive me',
      });
      const active = yield* open;
      const unrelated = yield* open;
      const reopening: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      for (const ref of [active, reopening]) {
        yield* archiver.store(`track-${ref.sessionId}`, 'createTrackedSession', {
          launchTarget: ref.launchTarget,
          membership: { _tag: 'project', projectId: project.id },
          origin: 'imported',
          record: { cwd, sessionId: ref.sessionId },
        });
      }
      archiver.select(active);
      observer.select(active);
      observer.subscribe(active);
      yield* observer.session(active, state => state.session?.status === 'active');

      const activateStarted = Deferred.makeUnsafe<undefined>();
      const finishActivate = Deferred.makeUnsafe<undefined>();
      const { activate, snooze } = harness;
      const snoozed: SessionKey[] = [];
      Object.assign(harness, {
        activate: ((ref, history) =>
          Deferred.succeed(activateStarted, undefined).pipe(
            Effect.andThen(Deferred.await(finishActivate)),
            Effect.andThen(activate(ref, history)),
          )) satisfies typeof activate,
        snooze: ((ref, hooks) =>
          Effect.sync(() => {
            snoozed.push(ref);
          }).pipe(Effect.andThen(snooze(ref, hooks)))) satisfies typeof snooze,
      });
      const activated = yield* observer.command('activate', 'activate', reopening).pipe(Effect.forkScoped);
      yield* Deferred.await(activateStarted);
      yield* archiver.store('archive', 'archiveProject', { id: project.id });
      archiver.client.close();
      yield* observer.session(active, state => state.session?.status === 'inactive');
      yield* Deferred.succeed(finishActivate, undefined);
      yield* Fiber.join(activated);
      yield* until(() => {
        const { sessions } = harness.registry.get(backendHarnessSnapshotAtom(TARGET));
        return sessions[reopening.sessionId]?.status === 'inactive' ? sessions : undefined;
      });
      assert.deepStrictEqual(snoozed, [active, reopening]);
      assert.strictEqual(
        harness.registry.get(backendHarnessSnapshotAtom(TARGET)).sessions[unrelated.sessionId].status,
        'active',
      );
      yield* until(() =>
        observer.client.received.find(frame => frame.type === 'selectionChanged' && frame.selected === null),
      );
    }).pipe(Effect.scoped),
  );

  it.live('retries a failed archived Project Snooze while the Session is idle', () =>
    Effect.gen(function* () {
      const { harness, home, open, port } = yield* hubWith('permission', { params: 'close=true' });
      const window = yield* openWindow(port, 'archive-retry');
      const cwd = join(home, 'workspace');
      const project = yield* window.store<StoreProject>('project', 'createProject', {
        _tag: 'directory',
        additionalDirectories: [],
        cwd,
        name: 'Archive me',
      });
      const ref = yield* open;
      yield* window.store('track', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'project', projectId: project.id },
        origin: 'imported',
        record: { cwd, sessionId: ref.sessionId },
      });
      window.select(ref);
      window.subscribe(ref);
      yield* window.session(ref, state => state.session?.status === 'active');
      const { snooze } = harness;
      let attempts = 0;
      Object.assign(harness, {
        snooze: ((target, hooks) =>
          Effect.suspend(() => {
            attempts += 1;
            return attempts === 1 ? Effect.fail(new Error('Transient session close failure')) : snooze(target, hooks);
          })) satisfies typeof snooze,
      });
      yield* window.store('archive', 'archiveProject', { id: project.id });
      yield* until(() => (attempts > 0 ? attempts : undefined));
      yield* Effect.sleep('100 millis');
      assert.strictEqual(attempts, 1);
      yield* window.session(ref, state => state.session?.status === 'inactive');
      assert.strictEqual(attempts, 2);
    }).pipe(Effect.scoped),
  );

  it.live('re-picks matching Tracked and live Workspace stamps for both windows', () =>
    Effect.gen(function* () {
      const { harness, home, port } = yield* hubWith('load-history');
      const cwd = join(home, 'workspace');
      const workspaceFile = join(home, 'original.code-workspace');
      const replacement = join(home, 'replacement.code-workspace');
      const extra = join(home, 'extra');
      writeFileSync(replacement, JSON.stringify({ folders: [{ path: cwd }] }));
      const first = yield* openWindow(port, 'repick-first');
      const second = yield* openWindow(port, 'repick-second');
      const project = yield* first.store<StoreProject>('project', 'createProject', {
        _tag: 'workspace',
        name: 'Workspace',
        workspaceFile,
      });
      const directories = { workspaceFile, additionalDirectories: [extra], directoriesEdited: true } as const;
      const ref: SessionKey = {
        launchTarget: TARGET,
        sessionId: yield* harness.createSession(TARGET, cwd, directories),
      };
      yield* first.store('track', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'project', projectId: project.id },
        origin: 'created',
        record: { cwd, sessionId: ref.sessionId, ...directories },
      });
      for (const window of [first, second]) {
        window.select(ref);
        window.subscribe(ref);
        window.client.send({ feed: { kind: 'summary' }, type: 'subscribe' });
        yield* window.session(ref, state => state.session?.workspaceFile === workspaceFile);
        yield* window.summary(state =>
          state.providers[TARGET].sessionHistory.some(
            row => row.sessionId === ref.sessionId && row.workspaceFile === workspaceFile,
          ),
        );
      }
      const repicked = yield* first.store<StoreProject>('re-pick', 'setProjectWorkspaceFile', {
        id: project.id,
        workspaceFile: replacement,
      });
      assert.strictEqual(repicked.id, project.id);
      const [tracked] = yield* second.store<readonly StoreTrackedSession[]>('rows', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      assert.include(tracked.payload, { workspaceFile: replacement, cwd, directoriesEdited: true });
      assert.deepStrictEqual(tracked.payload.additionalDirectories, [extra]);
      for (const window of [first, second]) {
        const { session } = yield* window.session(ref, state => state.session?.workspaceFile === replacement);
        assert.deepStrictEqual(session?.additionalDirectories, [extra]);
        assert.strictEqual(session?.cwd, cwd);
        assert.isTrue(session?.directoriesEdited);
        yield* window.summary(state =>
          state.providers[TARGET].sessionHistory.some(
            row => row.sessionId === ref.sessionId && row.workspaceFile === replacement,
          ),
        );
      }
    }).pipe(Effect.scoped),
  );

  it.live('reopens an archived Session from its Project folder when the stored cwd is missing', () =>
    Effect.gen(function* () {
      const { harness, home, port } = yield* hubWith('load-history');
      const cwd = join(home, 'workspace');
      const window = yield* openWindow(port, 'project-fallback');
      const workspaceFile = join(home, 'project.code-workspace');
      writeFileSync(workspaceFile, JSON.stringify({ folders: [{ path: cwd }] }));
      const project = yield* window.store<StoreProject>('project', 'createProject', {
        _tag: 'workspace',
        name: 'Workspace Project',
        workspaceFile,
      });
      const ref = { launchTarget: TARGET, sessionId: 'history-session-1' };
      const missingCwd = join(cwd, 'deleted-worktree');
      yield* window.store('track', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'project', projectId: project.id },
        origin: 'imported',
        record: { cwd: missingCwd, sessionId: ref.sessionId, _meta: { jetbrains: { air: { archived: true } } } },
      });
      assert.strictEqual((yield* window.command('activate', 'activate', ref)).status, 'ok');
      const [row] = yield* window.store<readonly StoreTrackedSession[]>('read', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      assert.strictEqual(row.cwd, missingCwd);
      assert.isUndefined(decodeHistoryEntry(row.payload).archived);
      assert.isTrue(
        harness.registry
          .get(rpcWireLogAtom(TARGET))
          .some(
            entry =>
              entry.direction === 'out' &&
              JSON.stringify(entry.message).includes(JSON.stringify(cwd)) &&
              JSON.stringify(entry.message).includes('"session/load"'),
          ),
      );
    }).pipe(Effect.scoped),
  );

  it.live('reopens a selected import from its tracked Project after a Provider restart', () =>
    Effect.gen(function* () {
      const { harness, home, port } = yield* hubWith('load-history');
      const window = yield* openWindow(port, 'restart-import');
      const originalCwd = join(home, 'workspace');
      const projectCwd = join(home, 'project');
      mkdirSync(projectCwd);
      const project = yield* window.store<StoreProject>('project', 'ensureProject', { cwd: projectCwd });
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      window.subscribe(ref);
      assert.strictEqual(
        (yield* window.command('import', 'importSession', {
          ...ref,
          cwd: originalCwd,
          projectId: project.id,
        })).status,
        'ok',
      );
      rmdirSync(originalCwd);
      assert.strictEqual((yield* window.command('restart', 'restartProvider', { launchTarget: TARGET })).status, 'ok');
      yield* window.session(ref, state => state.session?.status === 'active' && state.session.cwd === originalCwd);
      assert.isTrue(
        harness.registry
          .get(rpcWireLogAtom(TARGET))
          .some(
            entry =>
              entry.direction === 'out' &&
              JSON.stringify(entry.message).includes(JSON.stringify(projectCwd)) &&
              JSON.stringify(entry.message).includes('"session/load"'),
          ),
      );
      const [tracked] = yield* window.store<readonly StoreTrackedSession[]>('tracked', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      assert.strictEqual(tracked.cwd, originalCwd);
      assert.strictEqual(tracked.projectId, project.id);
    }).pipe(Effect.scoped),
  );

  it.live('attaches an earlier Activate without overwriting a newer Activate selection', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission');
      const older = yield* open;
      const newer = yield* open;
      const window = yield* openWindow(port, 'overlapping-activate');
      const started = Deferred.makeUnsafe<undefined>();
      const release = Deferred.makeUnsafe<undefined>();
      const { activate } = harness;
      Object.assign(harness, {
        activate: ((ref, history) =>
          (ref.sessionId === older.sessionId
            ? Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))
            : Effect.void
          ).pipe(Effect.andThen(activate(ref, history)))) satisfies typeof activate,
      });
      const pending = yield* window.command('slow', 'activate', older).pipe(Effect.forkScoped);
      yield* Deferred.await(started);
      assert.strictEqual((yield* window.command('quick', 'activate', newer)).status, 'ok');
      yield* Deferred.succeed(release, undefined);
      assert.strictEqual((yield* Fiber.join(pending)).status, 'ok');
      assert.deepStrictEqual(
        window.client.received.filter(frame => frame.type === 'selectionChanged').map(frame => frame.selected),
        [older, newer],
      );
      assert.strictEqual(
        (yield* window.command('attached', 'replaceDraft', { ...older, text: 'kept', version: 0 })).status,
        'ok',
      );
    }).pipe(Effect.scoped),
  );

  it.effect('refuses an unsupported reopen before selecting or changing its archived History row', () =>
    Effect.gen(function* () {
      const { harness, home, open, port } = yield* hubWith('load-history');
      const previous = yield* open;
      const window = yield* openWindow(port, 'unsupported-reopen');
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      yield* window.store('track', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'imported',
        record: {
          cwd: join(home, 'workspace'),
          sessionId: ref.sessionId,
          _meta: { jetbrains: { air: { archived: true } } },
        },
      });
      window.select(previous);
      updateHarnessSnapshot(harness.registry, TARGET, snapshot => ({
        ...snapshot,
        agentCapabilities: { ...snapshot.agentCapabilities, sessionLoad: false, sessionResume: true },
      }));

      const refusal = yield* window.command('unsupported', 'activate', ref);
      assert.strictEqual(refusal.status, 'refused');
      assert.strictEqual(refusal.reopenUnsupported, true);
      assert.isFalse(window.client.received.some(frame => frame.type === 'selectionChanged'));
      assert.isUndefined(harness.registry.get(backendHarnessSnapshotAtom(TARGET)).sessions[ref.sessionId]);
      const [row] = yield* window.store<readonly StoreTrackedSession[]>('tracked', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      assert.isTrue(decodeHistoryEntry(row.payload).archived);
      const replacement = yield* openWindow(port, 'unsupported-reopen');
      const restored = yield* until(() => replacement.client.received.find(frame => frame.type === 'windowRestored'));
      assert.deepStrictEqual(restored.selected, previous);
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect(
    'selects a failed activation so its defects remain visible, and preserves Selection with keepSelection',
    () =>
      Effect.gen(function* () {
        const { home, open, port } = yield* hubWith('load-history');
        const previous = yield* open;
        const window = yield* openWindow(port, 'failed-activate');
        const ref: SessionKey = { launchTarget: TARGET, sessionId: 'missing-on-provider' };
        yield* window.store('track', 'createTrackedSession', {
          launchTarget: TARGET,
          membership: { _tag: 'projectless' },
          origin: 'imported',
          record: { cwd: join(home, 'workspace'), sessionId: ref.sessionId },
        });
        window.select(previous);
        window.subscribe(ref);
        assert.strictEqual(
          (yield* window.command('background', 'activate', { ...ref, keepSelection: true })).status,
          'refused',
        );
        assert.isFalse(window.client.received.some(frame => frame.type === 'selectionChanged'));
        assert.strictEqual((yield* window.command('select', 'activate', ref)).status, 'refused');
        yield* window.session(
          ref,
          state => state.session?.status === 'inactive' && Boolean(state.session.defects?.length),
        );
        assert.deepStrictEqual(
          window.client.received.filter(frame => frame.type === 'selectionChanged').map(frame => frame.selected),
          [ref],
        );
      }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect('cancels an orphaned activation during load and lets the same window reopen on the shared Provider', () =>
    Effect.gen(function* () {
      const started = Deferred.makeUnsafe<undefined>();
      const cancelled = Deferred.makeUnsafe<undefined>();
      const resume = Deferred.makeUnsafe<undefined>();
      let gateNextLoad = false;
      const { home, open, port } = yield* hubWith('load-history', {
        beforeMcpBegin: () => {
          if (!gateNextLoad) return Effect.void;
          gateNextLoad = false;
          return Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(resume)),
            Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined).pipe(Effect.asVoid)),
          );
        },
      });
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      const peer = yield* openWindow(port, 'activate-peer');
      const held = yield* open;
      peer.select(held);
      peer.subscribe(held);
      peer.subscribe(ref);
      yield* peer.store('track', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'imported',
        record: { cwd: join(home, 'workspace'), sessionId: ref.sessionId },
      });
      const original = yield* openWindow(port, 'activate-orphan');
      gateNextLoad = true;
      original.client.send({ commandId: 'slow', input: ref, op: 'activate', type: 'command' });
      yield* Deferred.await(started);
      yield* peer.session(ref, state => state.session?.status === 'activating');
      original.client.close();
      yield* Effect.promise(() => original.client.waitClosed);
      yield* Deferred.await(cancelled);
      yield* peer.session(ref, state => state.session === null);
      yield* peer.session(held, state => state.session?.status === 'active');

      const dropped = yield* openWindow(port, 'activate-orphan');
      const firstRestore = yield* until(() => dropped.client.received.find(frame => frame.type === 'windowRestored'));
      assert.deepStrictEqual(firstRestore.reopen, ref);
      dropped.client.close();
      yield* Effect.promise(() => dropped.client.waitClosed);

      const reconnected = yield* openWindow(port, 'activate-orphan');
      const restored = yield* until(() => reconnected.client.received.find(frame => frame.type === 'windowRestored'));
      assert.deepStrictEqual(restored.reopen, ref);
      assert.strictEqual((yield* reconnected.command('reopen', 'activate', ref)).status, 'ok');
      yield* Deferred.succeed(resume, undefined);
      yield* peer.session(ref, state => state.session?.status === 'active' && texts(state).includes('Four.'));
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect('rolls back an interrupted directories reload and never tries to reopen the orphan again', () =>
    Effect.gen(function* () {
      const started = Deferred.makeUnsafe<undefined>();
      let binds = 0;
      let abandoned = 0;
      let editing = false;
      const revoked: string[] = [];
      const { harness, home, open, port } = yield* hubWith('load-history', {
        beforeMcpBind: () => {
          if (!editing) return Effect.void;
          binds += 1;
          return Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
        },
        onMcpAbandon: () => {
          abandoned += 1;
        },
        revoked,
      });
      updateHarnessSnapshot(harness.registry, TARGET, snapshot => ({
        ...snapshot,
        agentCapabilities: { ...snapshot.agentCapabilities, sessionAdditionalDirectories: true },
      }));
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      const peer = yield* openWindow(port, 'directory-peer');
      const held = yield* open;
      peer.select(held);
      peer.subscribe(held);
      peer.subscribe(ref);
      const owner = yield* openWindow(port, 'directory-owner');
      const previous = [join(home, 'previous')];
      yield* owner.store('track', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'imported',
        record: { cwd: join(home, 'workspace'), sessionId: ref.sessionId, additionalDirectories: previous },
      });
      assert.strictEqual((yield* owner.command('activate', 'activate', ref)).status, 'ok');
      editing = true;
      peer.client.send({
        commandId: 'edit',
        input: { ...ref, directories: [join(home, 'replacement')] },
        op: 'applyDirectories',
        type: 'command',
      });
      yield* Deferred.await(started);
      yield* peer.session(ref, state => state.session?.status === 'activating');

      owner.client.close();
      yield* peer.session(ref, state => state.session === null);
      yield* until(() => peer.client.received.find(frame => frame.commandId === 'edit'));
      yield* until(() => (revoked.filter(id => id === ref.sessionId).length === 2 ? true : undefined));
      const snapshot = harness.registry.get(backendHarnessSnapshotAtom(TARGET));
      assert.deepStrictEqual(
        snapshot.sessionHistory.find(entry => entry.sessionId === ref.sessionId)?.additionalDirectories,
        previous,
      );
      assert.strictEqual(binds, 1);
      assert.strictEqual(abandoned, 1);
      yield* peer.session(held, state => state.session?.status === 'active');
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect('continues the Provider restart after cancelling an orphaned internal reopen', () =>
    Effect.gen(function* () {
      const started = Deferred.makeUnsafe<undefined>();
      const revoked: string[] = [];
      let gateNextLoad = false;
      const { home, port } = yield* hubWith('load-history', {
        beforeMcpBegin: () => {
          if (!gateNextLoad) return Effect.void;
          gateNextLoad = false;
          return Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
        },
        revoked,
      });
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      const owner = yield* openWindow(port, 'restart-owner');
      const peer = yield* openWindow(port, 'restart-peer');
      peer.subscribe(ref);
      yield* owner.store('track', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'imported',
        record: { cwd: join(home, 'workspace'), sessionId: ref.sessionId },
      });
      assert.strictEqual((yield* owner.command('activate', 'activate', ref)).status, 'ok');
      gateNextLoad = true;
      peer.client.send({
        commandId: 'restart',
        input: { launchTarget: TARGET },
        op: 'restartProvider',
        type: 'command',
      });
      yield* Deferred.await(started);
      yield* peer.session(ref, state => state.session?.status === 'activating');

      owner.client.close();
      const restarted = yield* until(() => peer.client.received.find(frame => frame.commandId === 'restart'));
      assert.strictEqual(restarted.status, 'ok');
      yield* peer.session(ref, state => state.session === null);
      yield* until(() => (revoked.includes(ref.sessionId) ? true : undefined));
      assert.strictEqual((yield* peer.command('after-restart', 'activate', ref)).status, 'ok');
      yield* peer.session(ref, state => state.session?.status === 'active');
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect('releases a refused Archive when its last attachment expires', () =>
    Effect.gen(function* () {
      const revoked: string[] = [];
      const { harness, home, open, port } = yield* hubWith('permission', { params: 'close=true', revoked });
      const original = yield* openWindow(port, 'archive-owner');
      const remaining = yield* openWindow(port, 'archive-peer');
      const observer = yield* openWindow(port, 'archive-observer');
      const sent = yield* original.command('first', 'firstSend', { cwd: home, launchTarget: TARGET, text: 'go' });
      assert.strictEqual(sent.status, 'accepted');
      const ref = sent.session as SessionKey;
      const sentinel = yield* open;
      const held = yield* open;
      original.select(sentinel);
      remaining.select(ref);
      observer.select(held);
      observer.subscribe(sentinel);
      observer.subscribe(held);
      remaining.subscribe(ref);
      yield* remaining.session(ref, waiting);
      assert.strictEqual((yield* remaining.command('cancel', 'cancel', ref)).status, 'ok');
      yield* remaining.session(ref, state => state.session?.pendingClientRequest === undefined);
      updateHarnessSnapshot(harness.registry, TARGET, snapshot => ({
        ...snapshot,
        agentCapabilities: { ...snapshot.agentCapabilities, sessionArchive: true },
      }));
      assert.strictEqual((yield* remaining.command('archive', 'archiveSession', ref)).status, 'failed');
      yield* remaining.session(ref, state => state.session === null);
      yield* observer.session(sentinel, state => state.session?.status === 'active');

      original.client.close();
      yield* until(() => (revoked.includes(sentinel.sessionId) ? true : undefined));
      assert.notInclude(revoked, ref.sessionId);
      remaining.client.close();
      yield* until(() => (revoked.includes(ref.sessionId) ? true : undefined));
      yield* harness.revive(ref);
      assert.deepStrictEqual(
        revoked.filter(id => id === ref.sessionId),
        [ref.sessionId],
      );
      const [row] = yield* observer.store<readonly StoreTrackedSession[]>('tracked', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      assert.isTrue(decodeHistoryEntry(row.payload).archived);
      yield* observer.session(held, state => state.session?.status === 'active');
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.live('persists Last prompt time on turn end alongside the existing AIR metadata', () =>
    Effect.gen(function* () {
      const { harness, home, port } = yield* hubWith('load-history');
      const window = yield* openWindow(port, 'prompt-history');
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      const lastPromptAt = '2020-01-01T00:00:00.000Z';
      yield* window.store('track', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'imported',
        record: {
          _meta: { jetbrains: { air: { lastPromptAt, retained: true } } },
          cwd: join(home, 'workspace'),
          sessionId: ref.sessionId,
        },
      });
      assert.strictEqual((yield* window.command('activate', 'activate', ref)).status, 'ok');
      yield* harness.prompt(ref, 'Follow-up');
      let read = 0;
      const history = yield* Effect.suspend(() => {
        read += 1;
        return window.store<readonly StoreTrackedSession[]>(`tracked-${read}`, 'listTrackedSessions', {
          launchTarget: TARGET,
        });
      }).pipe(
        Effect.map(([row]) => decodeHistoryEntry(row.payload)),
        Effect.repeat({
          schedule: Schedule.spaced('10 millis'),
          until: row => row.lastPromptTime !== undefined && row.lastPromptTime > lastPromptAt,
        }),
        Effect.timeout('5 seconds'),
      );
      assert.deepStrictEqual(history._meta, { jetbrains: { air: { retained: true } } });
    }).pipe(Effect.scoped),
  );

  it.effect('installs a completed Provider runtime directly from its pinned catalog entry', () =>
    Effect.gen(function* () {
      const launchTarget = 'claude-agent-acp';
      const { home, port } = yield* hubWith('permission', { disabledProvider: launchTarget });
      const provider = join(home, 'providers', launchTarget);
      const version = '99.0.0';
      const dir = `runtime/${version}`;
      mkdirSync(join(provider, dir), { recursive: true });
      const current = join(provider, 'current.json');
      writeFileSync(
        current,
        JSON.stringify({
          active: null,
          catalog: [
            {
              dir,
              distribution: { _tag: 'npm', package: '@agentclientprotocol/claude-agent-acp', version },
              state: { _tag: 'completed' },
              version,
            },
          ],
          schemaVersion: 1,
        }),
      );
      const window = yield* openWindow(port, 'install-pinned');
      const peer = yield* openWindow(port, 'provider-observer');
      peer.client.send({ feed: { kind: 'summary' }, type: 'subscribe' });
      window.client.send({
        commandId: 'install-pinned',
        input: { launchTarget },
        op: 'installProvider',
        type: 'command',
      });
      const installed = yield* until(() => window.client.received.find(frame => frame.commandId === 'install-pinned'));
      assert.strictEqual(installed.status, 'ok');
      const state = JSON.parse(readFileSync(current, 'utf8')) as { active: unknown };
      assert.deepStrictEqual(state.active, { dir, version });
      const feed = yield* peer.summary(summary => {
        const { requirements } = summary.providers[launchTarget];
        const document = requirements?.info?.document;
        return requirements?.job._tag === 'Idle' && document?._tag === 'Read' && document.snapshot.active === version;
      });
      assert.isDefined(feed.providers[launchTarget].requirements?.info?.cli);
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.live('rescans a detached Provider and preserves an empty Session when the catalog changes', () =>
    Effect.gen(function* () {
      const { harness, home, port } = yield* hubWith('load-history');
      const window = yield* openWindow(port, 'rescan-models');
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      const command = (commandId: string, op: string, input: object) => {
        window.client.send({ commandId, input, op, type: 'command' });
        return until(() => window.client.received.find(frame => frame.commandId === commandId)?.status);
      };
      assert.strictEqual(yield* command('import', 'importSession', { ...ref, cwd: join(home, 'workspace') }), 'ok');
      window.select(null);
      window.subscribe(ref);
      const connection = () => harness.registry.get(backendHarnessSnapshotAtom(TARGET)).initializeResult;
      const before = connection();
      yield* until(() => harness.registry.get(configOptionIndexAtom(TARGET)));
      assert.strictEqual(yield* command('same', 'rescanModels', { launchTarget: TARGET }), 'ok');
      assert.strictEqual(connection(), before);
      harness.registry.set(configOptionIndexAtom(TARGET), undefined);
      assert.strictEqual(yield* command('changed', 'rescanModels', { launchTarget: TARGET }), 'ok');
      assert.notStrictEqual(connection(), before);
      yield* window.session(ref, state => state.session?.status === 'active' && texts(state).includes('Four.'));
      yield* harness.createSession(TARGET, join(home, 'workspace'));
      const restarted = connection();
      harness.registry.set(configOptionIndexAtom(TARGET), undefined);
      assert.strictEqual(yield* command('empty-session', 'rescanModels', { launchTarget: TARGET }), 'failed');
      assert.strictEqual(connection(), restarted);
    }).pipe(Effect.scoped),
  );

  it.live('cancelling restores queued content ahead of text typed during the turn', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission', { params: 'steering=true,images=true' });
      const ref = yield* open;
      const window = yield* openWindow(port, 'queue');
      window.select(ref);
      window.subscribe(ref);
      yield* harness.prompt(ref, 'in flight').pipe(Effect.forkScoped);
      yield* window.session(ref, state => texts(state).includes('in flight'));
      const command = (commandId: string, op: string, input: object = {}) => {
        window.client.send({ commandId, input: { ...ref, ...input }, op, type: 'command' });
        return until(() => window.client.received.find(frame => frame.commandId === commandId)?.status);
      };
      const image = { id: 'inline', mimeType: 'image/png', name: 'paste.png' };
      assert.strictEqual(yield* command('upload', 'uploadImage', { image: { ...image, data: 'aG9h' } }), 'ok');
      assert.strictEqual(
        yield* command('edit', 'replaceDraft', { attachments: [image], text: 'queued', version: 0 }),
        'ok',
      );
      assert.strictEqual(yield* command('queue', 'queue', { version: 1 }), 'ok');
      assert.strictEqual(
        yield* command('edit-again', 'replaceDraft', { attachments: [image], text: 'again', version: 2 }),
        'ok',
      );
      assert.strictEqual(yield* command('queue-again', 'queue', { version: 3 }), 'ok');
      assert.strictEqual(yield* command('edit-new', 'replaceDraft', { text: 'new', version: 4 }), 'ok');
      assert.strictEqual(yield* command('cancel', 'cancel'), 'ok');
      const { draft } = yield* window.session(ref, state => state.draft?.text === 'queued\nagain\nnew');
      assert.deepStrictEqual(draft?.attachments, [image, image]);
      assert.strictEqual(draft?.version, 6);
      assert.strictEqual(yield* command('late', 'replaceDraft', { text: 'late', version: 5 }), 'refused');
    }).pipe(Effect.scoped),
  );

  it.live('holds queued dispatch when the window disconnects during preflight and retries on reconnect', () =>
    Effect.gen(function* () {
      const { harness, home, open, port } = yield* hubWith('permission', {
        params: 'images=true,steering=true',
        sync: { attachmentGrace: '5 seconds' },
      });
      const ref = yield* open;
      const window = yield* openWindow(port, 'queue-preflight');
      window.select(ref);
      window.subscribe(ref);
      const started = Deferred.makeUnsafe<undefined>();
      const resume = Deferred.makeUnsafe<undefined>();
      const denied = Deferred.makeUnsafe<undefined>();
      const dispatchTrace = Deferred.makeUnsafe<string | undefined>();
      const traceId = 'c'.repeat(32);
      const { sendDraft } = harness;
      Object.assign(harness, {
        sendDraft: ((input, refs, inlines) =>
          Effect.option(Effect.currentSpan).pipe(
            Effect.tap(span => Deferred.succeed(dispatchTrace, Option.getOrUndefined(span)?.traceId)),
            Effect.andThen(Deferred.succeed(started, undefined)),
            Effect.andThen(Deferred.await(resume)),
            Effect.andThen(
              sendDraft(
                {
                  ...input,
                  canBegin: () => {
                    const allowed = input.canBegin?.() !== false;
                    if (!allowed) Deferred.doneUnsafe(denied, Effect.succeed(undefined));
                    return allowed;
                  },
                },
                refs,
                inlines,
              ),
            ),
          )) satisfies typeof sendDraft,
      });
      yield* harness.prompt(ref, 'first').pipe(Effect.forkScoped);
      yield* window.session(ref, state => texts(state).includes('first'));
      const uri = join(home, 'image.png');
      writeFileSync(
        uri,
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO6m/1sAAAAASUVORK5CYII=',
          'base64',
        ),
      );
      const send = (commandId: string, op: string, input: object) => {
        window.client.send({ commandId, input: { ...ref, ...input }, op, type: 'command' });
        return until(() => window.client.received.find(frame => frame.commandId === commandId)?.status);
      };
      assert.strictEqual(
        yield* send('edit', 'replaceDraft', {
          attachments: [{ id: 'path-image', mimeType: 'image/png', name: 'image.png', uri }],
          text: 'queued image',
          version: 0,
        }),
        'ok',
      );
      window.client.send({
        commandId: 'queue',
        input: { ...ref, version: 1 },
        op: 'queue',
        trace: { sampled: true, spanId: 'a'.repeat(16), traceId },
        type: 'command',
      });
      assert.strictEqual(
        yield* until(() => window.client.received.find(frame => frame.commandId === 'queue')?.status),
        'ok',
      );
      assert.strictEqual(yield* send('next-edit', 'replaceDraft', { text: 'another line', version: 2 }), 'ok');
      assert.strictEqual(yield* send('merge-queue', 'queue', { version: 3 }), 'ok');
      const pending = yield* window.session(ref, waiting);
      assert.strictEqual(
        yield* send('permission', 'answerPermission', {
          interactionId: pending.session!.pendingPermission!.id,
          optionId: 'allow',
        }),
        'ok',
      );
      yield* Deferred.await(started);
      assert.strictEqual(yield* Deferred.await(dispatchTrace), traceId);
      window.client.close();
      yield* Effect.promise(() => window.client.waitClosed);
      yield* Deferred.succeed(resume, undefined);
      yield* Deferred.await(denied);
      const back = yield* openWindow(port, 'queue-preflight');
      back.subscribe(ref);
      const dispatched = yield* back.session(ref, state => texts(state).includes('queued image\nanother line'));
      assert.strictEqual(dispatched.session?.transcript.items.filter(item => item.kind === 'user_message').length, 2);
    }).pipe(Effect.scoped),
  );

  it.effect('restores a queued image failure to both windows and clears the error on a draft edit', () =>
    Effect.gen(function* () {
      const { harness, home, open, port } = yield* hubWith('permission', {
        params: 'images=true,steering=true',
      });
      const ref = yield* open;
      const owner = yield* openWindow(port, 'queue-image-owner');
      const peer = yield* openWindow(port, 'queue-image-peer');
      for (const window of [owner, peer]) {
        window.select(ref);
        window.subscribe(ref);
      }
      updateHarnessSnapshot(harness.registry, TARGET, snapshot => ({
        ...snapshot,
        sessions: {
          ...snapshot.sessions,
          [ref.sessionId]: { ...snapshot.sessions[ref.sessionId], pendingClientRequest: 'prompt' },
        },
      }));
      const image = { id: 'file', mimeType: 'image/png', name: 'missing.png', uri: join(home, 'missing.png') };
      assert.strictEqual(
        (yield* owner.command('edit', 'replaceDraft', { ...ref, attachments: [image], text: 'follow-up', version: 0 }))
          .status,
        'ok',
      );
      assert.strictEqual((yield* owner.command('queue', 'queue', { ...ref, version: 1 })).status, 'ok');
      updateHarnessSnapshot(harness.registry, TARGET, snapshot => endClientRequest(snapshot, ref.sessionId));
      for (const window of [owner, peer]) {
        const { draft } = yield* window.session(ref, state => state.draft?.error === 'image-failed');
        assert.strictEqual(draft?.queued, undefined);
        assert.strictEqual(draft?.text, 'follow-up');
        assert.deepStrictEqual(draft?.attachments, [image]);
      }
      assert.strictEqual(
        (yield* peer.command('trim', 'replaceDraft', { ...ref, version: 3, text: 'follow-up' })).status,
        'ok',
      );
      yield* owner.session(ref, state => state.draft?.version === 4 && state.draft.error === undefined);
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.live('rechecks live work after awaiting an earlier close in the idle sweep', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission', {
        params: 'close=true',
        sync: { idleSweepInterval: '25 millis' },
      });
      const second = yield* open;
      const first = yield* open;
      const window = yield* openWindow(port, 'idle-sweep');
      window.select(second);
      window.select(null);
      window.subscribe(second);
      assert.strictEqual(
        (yield* window.command('draft', 'replaceDraft', { ...second, text: 'New work', version: 0 })).status,
        'ok',
      );
      const closingFirst = yield* Deferred.make<undefined>();
      const resumeClose = yield* Deferred.make<undefined>();
      const checkedSecond = yield* Deferred.make<undefined>();
      const { snooze } = harness;
      Object.assign(harness, {
        snooze: ((ref, options) =>
          ref.sessionId === first.sessionId
            ? Deferred.succeed(closingFirst, undefined).pipe(
                Effect.andThen(Deferred.await(resumeClose)),
                Effect.andThen(snooze(ref, options)),
              )
            : snooze(ref, options).pipe(
                Effect.tap(() => Deferred.succeed(checkedSecond, undefined)),
                Effect.asVoid,
              )) satisfies typeof snooze,
      });
      updateHarnessSnapshot(harness.registry, TARGET, snapshot => ({
        ...snapshot,
        sessionHistory: snapshot.sessionHistory.map(entry => ({
          ...entry,
          updatedAt: '1970-01-01T00:00:00.000Z',
        })),
      }));
      yield* Deferred.await(closingFirst);
      assert.strictEqual((yield* window.command('send', 'send', { ...second, version: 1 })).status, 'accepted');
      yield* window.session(second, waiting);
      yield* Deferred.succeed(resumeClose, undefined);
      yield* Deferred.await(checkedSecond);
      const snapshot = harness.registry.get(backendHarnessSnapshotAtom(TARGET));
      assert.strictEqual(snapshot.sessions[first.sessionId].status, 'inactive');
      assert.strictEqual(snapshot.sessions[second.sessionId].pendingClientRequest, 'prompt');
    }).pipe(Effect.scoped),
  );

  it.live('refuses Send and preserves its draft while an idle close is pending', () =>
    Effect.gen(function* () {
      const closing = yield* Deferred.make<undefined>();
      const finishClose = yield* Deferred.make<undefined>();
      let closingId: string | undefined;
      const { harness, open, port } = yield* hubWith('permission', {
        params: 'close=true',
        sync: { idleSweepInterval: '25 millis' },
        beforeRevoke: sessionId =>
          sessionId === closingId
            ? Deferred.succeed(closing, undefined).pipe(Effect.andThen(Deferred.await(finishClose)))
            : Effect.void,
      });
      const ref = yield* open;
      closingId = ref.sessionId;
      const window = yield* openWindow(port, 'pending-idle-close');
      window.select(ref);
      window.select(null);
      window.subscribe(ref);
      const input = { ...ref, text: 'Keep this draft', version: 0 };
      assert.strictEqual((yield* window.command('draft', 'replaceDraft', input)).status, 'ok');

      updateHarnessSnapshot(harness.registry, TARGET, snapshot => ({
        ...snapshot,
        sessionHistory: snapshot.sessionHistory.map(entry => ({ ...entry, updatedAt: '1970-01-01T00:00:00.000Z' })),
      }));
      yield* Deferred.await(closing);
      const sent = yield* window.command('send', 'send', { ...ref, version: 1 });
      yield* Deferred.succeed(finishClose, undefined);

      assert.strictEqual(sent.status, 'refused');
      const state = yield* window.session(ref, latest => latest.session?.status === 'inactive');
      assert.strictEqual(state.draft?.text, input.text);
      assert.strictEqual(state.draft?.version, 1);
      assert.isUndefined(state.acceptedSends);
    }).pipe(Effect.scoped),
  );

  it.live('Snooze clears every Selection of the Session and preserves its draft', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission', { params: 'close=true' });
      const ref = yield* open;
      const first = yield* openWindow(port, 'one');
      const second = yield* openWindow(port, 'two');
      for (const window of [first, second]) {
        window.select(ref);
        window.subscribe(ref);
      }
      harness.setDraft(ref, 'keep');
      yield* second.session(ref, state => state.draft?.text === 'keep');
      first.client.send({ commandId: 'snooze', input: ref, op: 'snooze', type: 'command' });
      assert.strictEqual(
        yield* until(() => first.client.received.find(frame => frame.commandId === 'snooze')?.status),
        'ok',
      );
      const state = yield* second.session(ref, current => current.session?.status === 'inactive');
      assert.strictEqual(state.draft?.text, 'keep');
      const reconnected = yield* openWindow(port, 'two');
      const restored = yield* until(() => reconnected.client.received.find(frame => frame.type === 'windowRestored'));
      assert.isNull(restored.selected);
    }).pipe(Effect.scoped),
  );

  for (const op of ['snooze', 'deleteSession'] as const) {
    it.effect(`clears expired reopen intent after ${op} in another window`, () =>
      Effect.gen(function* () {
        const { open, port } = yield* hubWith('permission');
        const ref = yield* open;
        const sentinel = yield* open;
        const owner = yield* openWindow(port, 'expired-owner');
        const peer = yield* openWindow(port, 'remaining-peer');
        owner.select(sentinel);
        owner.select(ref);
        peer.select(ref);
        peer.subscribe(sentinel);
        yield* peer.session(sentinel, state => state.session?.status === 'active');
        owner.client.close();
        yield* Effect.promise(() => owner.client.waitClosed);
        yield* peer.session(sentinel, state => state.session === null);
        assert.strictEqual((yield* peer.command('close', op, ref)).status, 'ok');
        const reconnected = yield* openWindow(port, 'expired-owner');
        const restored = yield* until(() => reconnected.client.received.find(frame => frame.type === 'windowRestored'));
        assert.isNull(restored.selected);
        assert.isUndefined(restored.reopen);
      }).pipe(Effect.scoped, TestClock.withLive),
    );
  }

  it.live('clears attached Selections on Snooze after the Provider stops', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission');
      const ref = yield* open;
      const first = yield* openWindow(port, 'snooze-provider-stopped');
      const second = yield* openWindow(port, 'snooze-provider-stopped-peer');
      for (const window of [first, second]) {
        window.select(ref);
        window.subscribe(ref);
      }
      harness.setDraft(ref, 'Keep this draft');
      yield* second.session(ref, state => state.draft?.text === 'Keep this draft');
      assert.strictEqual((yield* first.command('disable', 'disableProvider', { launchTarget: TARGET })).status, 'ok');
      assert.strictEqual((yield* first.command('snooze', 'snooze', ref)).status, 'ok');
      for (const window of [first, second]) {
        const selection = yield* until(() => window.client.received.find(frame => frame.type === 'selectionChanged'));
        assert.isNull(selection.selected);
      }
      assert.strictEqual((yield* second.command('cancel', 'cancel', ref)).status, 'not-attached');
      const state = yield* second.session(ref, latest => latest.session?.status === 'inactive');
      assert.strictEqual(state.draft?.text, 'Keep this draft');
    }).pipe(Effect.scoped),
  );

  it.effect('keeps a Handoff waiting on input after the starting attachment expires and anchors the retry', () =>
    Effect.gen(function* () {
      const { harness, home, open, port } = yield* hubWith('permission', {
        localMcp: true,
        params: 'handoff=true,steering=true',
        sync: { handoffSourceTimeout: '2 seconds' },
      });
      mkdirSync(join(home, 'destination'));
      const ref = yield* open;
      const starting = yield* openWindow(port, 'handoff-start');
      const peer = yield* openWindow(port, 'handoff-peer');
      for (const window of [starting, peer]) {
        window.select(ref);
        window.subscribe(ref);
      }
      const other = yield* open;
      starting.select(other);
      const command = (commandId: string, op: string, input: object) => {
        starting.client.send({ commandId, input, op, type: 'command' });
        return until(() => starting.client.received.find(frame => frame.commandId === commandId)?.status);
      };
      assert.strictEqual(
        yield* command('edit-other', 'replaceDraft', { ...other, text: 'Other draft', version: 0 }),
        'ok',
      );
      const sendPreflight = Deferred.makeUnsafe<undefined>();
      const resumeSend = Deferred.makeUnsafe<undefined>();
      const { sendDraft } = harness;
      Object.assign(harness, {
        sendDraft: ((...args) =>
          Deferred.succeed(sendPreflight, undefined).pipe(
            Effect.andThen(Deferred.await(resumeSend)),
            Effect.andThen(sendDraft(...args)),
          )) satisfies typeof sendDraft,
      });
      const sendOther = command('send-other', 'send', { ...other, version: 1 });
      yield* Deferred.await(sendPreflight);
      starting.client.send({
        commandId: 'handoff',
        input: {
          ...ref,
          additionalDirectories: [join(home, 'workspace')],
          cwd: join(home, 'destination'),
          mode: 'continue',
          target: TARGET,
        },
        op: 'startHandoff',
        type: 'command',
      });
      const source = yield* peer.session(ref, waiting);
      const marker = source.session?.transcript.items.find(
        item => item.kind === 'tool_call' && item.handoffAccepted === true,
      );
      assert.isTrue(marker?.kind === 'tool_call');
      starting.client.send({
        commandId: 'overlapping-handoff',
        input: { ...other, mode: 'implement_plan', planFile: join(home, 'plan.md'), target: TARGET },
        op: 'startHandoff',
        type: 'command',
      });
      assert.strictEqual(
        yield* until(() => starting.client.received.find(frame => frame.commandId === 'overlapping-handoff')?.status),
        'refused',
      );
      yield* Deferred.succeed(resumeSend, undefined);
      assert.strictEqual(yield* sendOther, 'refused');
      assert.strictEqual(
        yield* command('first-while-handoff', 'firstSend', {
          cwd: join(home, 'workspace'),
          launchTarget: TARGET,
          text: 'First draft',
        }),
        'refused',
      );
      starting.subscribe(other);
      yield* harness.prompt(other, 'An unrelated turn').pipe(Effect.forkScoped);
      yield* starting.session(other, state => texts(state).includes('An unrelated turn'));
      assert.strictEqual(yield* command('queue-other', 'queue', { ...other, version: 1 }), 'ok');
      assert.strictEqual(yield* command('edit-queue-other', 'editQueued', other), 'ok');
      starting.client.close();
      yield* Effect.promise(() => starting.client.waitClosed);
      yield* Effect.sleep('2200 millis');
      assert.isFalse(peer.client.received.some(frame => frame.type === 'selectionChanged'));
      peer.select(null);
      peer.client.send({
        commandId: 'continue-source',
        input: { ...ref, interactionId: source.session!.pendingPermission!.id, optionId: 'allow' },
        op: 'answerPermission',
        type: 'command',
      });
      yield* peer.session(
        ref,
        state =>
          state.handoffReady === true &&
          state.session?.pendingClientRequest === undefined &&
          texts(state).includes('Done.'),
      );
      for (const kind of ['turn-ended', 'handoff-failed']) {
        yield* until(() =>
          peer.client.received.find(
            frame => frame.type === 'attention' && (frame.event as { kind: string }).kind === kind,
          ),
        );
      }
      peer.client.send({ commandId: 'retry', input: ref, op: 'retryHandoff', type: 'command' });
      const result = yield* until(() => peer.client.received.find(frame => frame.commandId === 'retry'));
      assert.strictEqual(result.status, 'accepted');
      const target = result.session as SessionKey;
      assert.notStrictEqual(target.sessionId, ref.sessionId);
      const selection = yield* until(() => peer.client.received.find(frame => frame.type === 'selectionChanged'));
      assert.deepStrictEqual(selection.selected, target);
      peer.subscribe(target);
      const seeded = yield* peer.session(target, state => texts(state).includes('Run checks'));
      assert.strictEqual(seeded.session?.cwd, join(home, 'destination'));
      assert.deepStrictEqual(seeded.session?.additionalDirectories, [join(home, 'workspace')]);
      const links = yield* peer.store<readonly { kind: string; to: SessionKey; toolCallId?: string }[]>(
        'handoff-lineage',
        'listSessionLinks',
        ref,
      );
      assert.strictEqual(
        links.find(link => link.kind === 'handoff' && link.to.sessionId === target.sessionId)?.toolCallId,
        marker?.kind === 'tool_call' ? marker.toolCallId : undefined,
      );
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect.each(['rejection', 'refusal'])('retries a background Handoff after a %s', failure =>
    Effect.gen(function* () {
      const { harness, home, open, port } = yield* hubWith('permission', {
        localMcp: true,
        params: 'config=true,recommended=true,handoff=true',
      });
      const source = yield* open;
      const other = yield* open;
      const window = yield* openWindow(port, 'late-handoff-failure');
      window.select(other);
      window.select(source);
      window.subscribe(source);
      const rejectTarget = yield* Deferred.make<undefined>();
      const { promptTurn } = harness;
      let rejectFirstTarget = true;
      Object.assign(harness, {
        promptTurn: (input => {
          if (!rejectFirstTarget) return promptTurn(input);
          rejectFirstTarget = false;
          return (input.onDispatched ?? Effect.void).pipe(
            Effect.andThen(Deferred.await(rejectTarget)),
            Effect.as(
              failure === 'refusal'
                ? { _tag: 'Ended', stopReason: 'refusal' }
                : { _tag: 'Rejected', error: { code: -32602, message: Redacted.make('Target rejected prompt') } },
            ),
          );
        }) satisfies typeof promptTurn,
      });
      const cwd = join(home, 'workspace');
      const project = yield* window.store<StoreProject>('destination-project', 'ensureProject', {
        cwd: join(home, 'destination'),
      });
      const workstream = yield* window.store<{ id: string }>('workstream', 'createWorkstream', {
        name: 'Source work',
      });
      yield* window.store('source-row', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'imported',
        record: { cwd, sessionId: source.sessionId },
        workstreamId: workstream.id,
      });
      const destination = {
        background: true,
        config: { model: 'mock-model' },
        mode: 'implement_plan',
        planFile: join(home, 'plan.md'),
        projectId: project.id,
        target: TARGET,
      };
      const started = yield* window.command('handoff', 'startHandoff', { ...source, ...destination });
      assert.strictEqual(started.status, 'accepted');
      // A plan-only Handoff never asked the source to submit a document, even during target delivery.
      const unsolicited = yield* promptTurn({ ...source, text: 'Test calling the `submit_handoff`' }).pipe(
        Effect.timeout('4 seconds'),
      );
      assert.strictEqual(unsolicited._tag, 'Rejected');
      assert.strictEqual((yield* window.command('early-retry', 'retryHandoff', source)).status, 'refused');
      window.select(other);
      assert.strictEqual(
        (yield* window.command('overlap', 'startHandoff', { ...other, ...destination })).status,
        'refused',
      );
      assert.isFalse(window.client.received.some(frame => frame.type === 'selectionChanged'));
      yield* window.session(source, state => state.handoffReady === false);
      yield* Deferred.succeed(rejectTarget, undefined);
      yield* until(() =>
        window.client.received.find(
          frame => frame.type === 'attention' && (frame.event as { kind: string }).kind === 'handoff-failed',
        ),
      );
      yield* window.session(source, state => state.handoffReady === true);

      const completions = () =>
        window.client.received.filter(
          frame => frame.type === 'attention' && (frame.event as { kind: string }).kind === 'handoff-completed',
        );
      assert.lengthOf(completions(), 0);

      const retried = yield* window.command('retry', 'retryHandoff', source);
      assert.strictEqual(retried.status, 'accepted');
      const target = retried.session as SessionKey;
      assert.notDeepEqual(target, started.session);
      window.subscribe(target);
      const state = yield* window.session(target, waiting);
      assert.lengthOf(completions(), 0);
      const tracked = yield* window.store<readonly StoreTrackedSession[]>('target-rows', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      const row = tracked.find(candidate => candidate.sessionId === target.sessionId);
      assert.strictEqual(row?.projectId, project.id);
      assert.strictEqual(row?.workstreamId, workstream.id);
      assert.isTrue(
        state.session?.configuration?.some(option => option.id === 'model' && option.currentValue === 'mock-model'),
      );
      assert.isTrue(
        state.session?.configuration?.some(option => option.id === 'mode' && option.currentValue === 'build'),
      );
      assert.isFalse(window.client.received.some(frame => frame.type === 'selectionChanged'));
      assert.strictEqual(
        (yield* window.command('allow', 'answerPermission', {
          ...target,
          interactionId: state.session.pendingPermission!.id,
          optionId: 'allow',
        })).status,
        'ok',
      );
      yield* window.session(target, latest => latest.session?.pendingClientRequest === undefined);
      yield* window.session(source, latest => latest.handoffReady === false);
      const completed = yield* until(() => completions()[0]);
      assert.deepStrictEqual(completed.event, {
        kind: 'handoff-completed',
        launchTarget: TARGET,
        mode: 'implement_plan',
        sequence: 1,
        source,
      });
      assert.lengthOf(completions(), 1);
      assert.strictEqual((yield* window.command('retry-finished', 'retryHandoff', source)).status, 'refused');
      window.client.close();
      const reconnected = yield* openWindow(port, 'late-handoff-failure');
      const replayed = yield* until(() =>
        reconnected.client.received.find(
          frame => frame.type === 'attention' && (frame.event as { kind: string }).kind === 'handoff-completed',
        ),
      );
      assert.deepStrictEqual(replayed.event, completed.event);
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.live.each(['moved', 'deleted'])(
    'an explicit Handoff destination inherits the current Workstream when it is %s during session creation',
    change =>
      Effect.gen(function* () {
        const { harness, home, open, port } = yield* hubWith('permission', { localMcp: true });
        const source = yield* open;
        const window = yield* openWindow(port, 'handoff-membership');
        const sourceProject = yield* window.store<StoreProject>('source-project', 'ensureProject', {
          cwd: join(home, 'workspace'),
        });
        const destination = yield* window.store<StoreProject>('destination', 'ensureProject', {
          cwd: join(home, 'destination'),
        });
        const workstream = yield* window.store<{ id: string }>('workstream', 'createWorkstream', { name: 'Original' });
        yield* window.store('track', 'createTrackedSession', {
          launchTarget: TARGET,
          membership: { _tag: 'project', projectId: sourceProject.id },
          origin: 'created',
          record: { cwd: join(home, 'workspace'), sessionId: source.sessionId },
          workstreamId: workstream.id,
        });
        const creating = Deferred.makeUnsafe<undefined>();
        const finish = Deferred.makeUnsafe<undefined>();
        const { createSession } = harness;
        Object.assign(harness, {
          createSession: ((...args) =>
            Deferred.succeed(creating, undefined).pipe(
              Effect.andThen(Deferred.await(finish)),
              Effect.andThen(createSession(...args)),
            )) satisfies typeof createSession,
        });
        window.select(source);
        const handoff = window.command('handoff', 'startHandoff', {
          ...source,
          mode: 'implement_plan',
          planFile: join(home, 'plan.md'),
          projectId: destination.id,
          target: TARGET,
        });
        yield* Deferred.await(creating);
        let workstreamId: string | null = null;
        if (change === 'moved') {
          const next = yield* window.store<{ id: string }>('next', 'createWorkstream', { name: 'Next' });
          workstreamId = next.id;
          yield* window.store('adopt', 'adoptSession', { ...source, workstreamId });
        } else {
          yield* window.store('delete-workstream', 'deleteWorkstream', { id: workstream.id });
        }
        yield* Deferred.succeed(finish, undefined);
        const result = yield* handoff;
        assert.strictEqual(result.status, 'accepted');
        const target = result.session as SessionKey;
        const rows = yield* window.store<readonly StoreTrackedSession[]>('rows', 'listTrackedSessions', {
          launchTarget: TARGET,
        });
        const tracked = rows.find(row => row.sessionId === target.sessionId);
        assert.strictEqual(tracked?.projectId, destination.id);
        assert.strictEqual(tracked?.workstreamId, workstreamId);
      }).pipe(Effect.scoped),
  );

  it.live.each(['before completion', 'after completion'])(
    'delivers a limit-stop Handoff archive offer when the originating window reloads %s',
    reload =>
      Effect.gen(function* () {
        const { harness, home, open, port } = yield* hubWith('permission', {
          localMcp: true,
          sync: { attachmentGrace: '5 seconds' },
        });
        const source = yield* open;
        const first = yield* openWindow(port, 'handoff-reload', false, 'first-app');
        first.select(source);
        const finish = Deferred.makeUnsafe<undefined>();
        Object.assign(harness, {
          promptTurn: (input =>
            (input.onDispatched ?? Effect.void).pipe(
              Effect.andThen(Deferred.await(finish)),
              Effect.as({
                _tag: 'Ended',
                stopReason: 'max_tokens',
                failure: {
                  actions: [],
                  category: 'limit',
                  id: 'limit',
                  revision: 1,
                  severity: 'warning',
                  title: 'Limit reached',
                },
              }),
            )) satisfies typeof harness.promptTurn,
        });
        const handoff = yield* first.command('handoff', 'startHandoff', {
          ...source,
          mode: 'implement_plan',
          planFile: join(home, 'plan.md'),
          target: TARGET,
        });
        assert.strictEqual(handoff.status, 'accepted');
        const target = handoff.session as SessionKey;
        const peer = yield* openWindow(port, 'handoff-peer');
        first.client.close();
        yield* Effect.promise(() => first.client.waitClosed);
        if (reload === 'after completion') {
          // Wait for the Hub to observe the disconnect before allowing the turn to finish.
          yield* Effect.sleep('100 millis');
          yield* Deferred.succeed(finish, undefined);
          yield* Effect.sleep('100 millis');
        }
        const replacement = yield* openWindow(port, 'handoff-reload', false, 'reloaded-app');
        if (reload === 'before completion') {
          yield* until(() => replacement.client.received.find(frame => frame.type === 'windowRestored'));
          yield* Deferred.succeed(finish, undefined);
        }
        const completed = (frame: { type?: unknown; event?: unknown }) =>
          frame.type === 'attention' && (frame.event as { kind: string }).kind === 'handoff-completed';
        const offer = yield* until(() => replacement.client.received.find(completed));
        assert.deepInclude(offer.event as object, { source, sequence: 1 });
        assert.lengthOf(replacement.client.received.filter(completed), 1);
        assert.lengthOf(peer.client.received.filter(completed), 0);
        replacement.client.close();
        const nextApp = yield* openWindow(port, 'handoff-reload', false, 'third-app');
        const restored = yield* until(() => nextApp.client.received.find(frame => frame.type === 'windowRestored'));
        assert.deepStrictEqual(restored.selected, target);
        assert.lengthOf(nextApp.client.received.filter(completed), 0);
      }).pipe(Effect.scoped),
  );

  it.live('keeps a cleared Workspace directory list when a Handoff inherits its source', () =>
    Effect.gen(function* () {
      const { home, open, port } = yield* hubWith('permission', { localMcp: true });
      const source = yield* open;
      const window = yield* openWindow(port, 'handoff-directories');
      const cwd = join(home, 'workspace');
      const workspaceFile = join(home, 'project.code-workspace');
      writeFileSync(workspaceFile, JSON.stringify({ folders: [{ path: cwd }, { path: join(home, 'extra') }] }));
      yield* window.store('track-source', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'imported',
        record: { cwd, directoriesEdited: true, sessionId: source.sessionId, workspaceFile },
      });
      window.select(source);
      const result = yield* window.command('handoff', 'startHandoff', {
        ...source,
        additionalDirectories: [],
        background: true,
        mode: 'implement_plan',
        planFile: join(home, 'plan.md'),
        target: TARGET,
        workspaceFile,
      });
      assert.strictEqual(result.status, 'accepted');
      const rows = yield* window.store<readonly StoreTrackedSession[]>('target-rows', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      const target = rows.find(row => row.sessionId === (result.session as SessionKey).sessionId);
      assert.strictEqual(target?.payload.directoriesEdited, true);
      assert.isUndefined(target?.payload.additionalDirectories);
      assert.strictEqual(target?.payload.workspaceFile, workspaceFile);
    }).pipe(Effect.scoped),
  );

  it.effect('refuses a source-prompting Handoff before dispatch when the Session has no Hub credential', () =>
    Effect.gen(function* () {
      const { open, port } = yield* hubWith('permission', { localMcp: true });
      const source = yield* open;
      const window = yield* openWindow(port, 'handoff-no-credential');
      window.select(source);
      window.subscribe(source);
      const result = yield* window.command('handoff', 'startHandoff', { ...source, mode: 'continue', target: TARGET });
      assert.strictEqual(result.status, 'refused');
      const state = yield* window.session(source, latest => latest.session !== null);
      assert.deepStrictEqual(state.session?.transcript.items, []);
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect('times out a stalled Handoff source without a Pending interaction and unlocks Send', () =>
    Effect.gen(function* () {
      const { open, port } = yield* hubWith('cancel-midstream', {
        localMcp: true,
        params: 'mcp=true',
        sync: { handoffSourceTimeout: '500 millis' },
      });
      const source = yield* open;
      const window = yield* openWindow(port, 'handoff-source-timeout');
      window.select(source);
      window.subscribe(source);
      const handoff = window.command('stalled', 'startHandoff', { ...source, mode: 'continue', target: TARGET });
      yield* window.session(source, state => state.session?.pendingClientRequest === 'prompt');
      assert.strictEqual((yield* handoff).status, 'refused');
      yield* window.session(source, state => state.session?.pendingClientRequest === undefined);
      assert.strictEqual(
        (yield* window.command('draft', 'replaceDraft', { ...source, text: 'New prompt', version: 0 })).status,
        'ok',
      );
      assert.strictEqual((yield* window.command('send', 'send', { ...source, version: 1 })).status, 'accepted');
      yield* window.command('cancel', 'cancel', source);
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.live('holds a queued source message until the Handoff target dispatches', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission', {
        localMcp: true,
        params: 'handoff=true,steering=true',
      });
      const source = yield* open;
      const window = yield* openWindow(port, 'queue-during-handoff');
      window.select(source);
      window.subscribe(source);
      const creatingTarget = Deferred.makeUnsafe<undefined>();
      const releaseTarget = Deferred.makeUnsafe<undefined>();
      const dispatchingQueued = Deferred.makeUnsafe<undefined>();
      const { createSession, sendDraft } = harness;
      Object.assign(harness, {
        createSession: ((...args) =>
          Deferred.succeed(creatingTarget, undefined).pipe(
            Effect.andThen(Deferred.await(releaseTarget)),
            Effect.andThen(createSession(...args)),
          )) satisfies typeof createSession,
        sendDraft: ((...args) =>
          Deferred.succeed(dispatchingQueued, undefined).pipe(
            Effect.andThen(sendDraft(...args)),
          )) satisfies typeof sendDraft,
      });
      const handoff = yield* window
        .command('handoff', 'startHandoff', {
          ...source,
          mode: 'continue',
          target: TARGET,
        })
        .pipe(Effect.forkScoped);
      yield* window.session(source, state => state.session?.pendingClientRequest === 'prompt');
      assert.strictEqual(
        (yield* window.command('edit', 'replaceDraft', { ...source, text: 'After Handoff', version: 0 })).status,
        'ok',
      );
      assert.strictEqual((yield* window.command('queue', 'queue', { ...source, version: 1 })).status, 'ok');
      const state = yield* window.session(source, waiting);
      assert.strictEqual(
        (yield* window.command('allow', 'answerPermission', {
          ...source,
          interactionId: state.session!.pendingPermission!.id,
          optionId: 'allow',
        })).status,
        'ok',
      );
      yield* Deferred.await(creatingTarget);
      assert.isTrue(Option.isNone(yield* Deferred.await(dispatchingQueued).pipe(Effect.timeoutOption('100 millis'))));
      yield* Deferred.succeed(releaseTarget, undefined);
      assert.strictEqual((yield* Fiber.join(handoff)).status, 'accepted');
      yield* window.session(source, latest => texts(latest).includes('After Handoff'));
    }).pipe(Effect.scoped),
  );

  it.live('cancels a foreground Spawned child when its parent is cancelled', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission', {
        localMcp: true,
        handoffEnabled: false,
        params: 'close=true,spawn=foreground',
      });
      const parent = yield* open;
      const owner = yield* openWindow(port, 'foreground-parent');
      owner.select(parent);
      owner.subscribe(parent);
      yield* harness.prompt(parent, 'spawn a child').pipe(Effect.forkScoped);
      yield* owner.session(parent, state => Object.values(state.subagents).some(child => child.pendingPermission));
      owner.client.send({ commandId: 'cancel-parent', input: parent, op: 'cancel', type: 'command' });
      assert.strictEqual(
        yield* until(() => owner.client.received.find(frame => frame.commandId === 'cancel-parent')?.status),
        'ok',
      );
      yield* owner.session(parent, state =>
        Object.values(state.subagents).some(child => child.state?.state === 'cancelled'),
      );
    }).pipe(Effect.scoped),
  );

  it.live('links a locally spawned child and releases its tree while a peer Session stays live', () =>
    Effect.gen(function* () {
      const { open, port } = yield* hubWith('permission', {
        localMcp: true,
        handoffEnabled: false,
        params: 'close=true,spawn=true',
      });
      const parent = yield* open;
      const peer = yield* open;
      const owner = yield* openWindow(port, 'parent-owner');
      const watcher = yield* openWindow(port, 'peer-owner');
      owner.select(parent);
      owner.subscribe(parent);
      watcher.select(peer);
      watcher.subscribe(peer);
      watcher.subscribe(parent);
      const send = (window: typeof owner, ref: SessionKey, commandId: string, text: string) =>
        Effect.gen(function* () {
          window.client.send({
            commandId: `${commandId}-draft`,
            input: { ...ref, text, version: 0 },
            op: 'replaceDraft',
            type: 'command',
          });
          const { draft } = yield* window.session(ref, state => state.draft?.text === text);
          window.client.send({ commandId, input: { ...ref, version: draft!.version }, op: 'send', type: 'command' });
          return yield* window.session(ref, waiting);
        });
      const peerPending = yield* send(watcher, peer, 'peer', 'hold');
      yield* send(owner, parent, 'parent', 'spawn a child');
      const withChild = yield* watcher.session(parent, state =>
        Object.values(state.subagents).some(child => child.pendingPermission),
      );
      const spawned = Object.values(withChild.subagents).find(child => child.pendingPermission)!;
      owner.client.send({ input: parent, op: 'listSessionLinks', requestId: 'spawn-lineage', type: 'store' });
      const lineage = yield* until(() => owner.client.received.find(frame => frame.requestId === 'spawn-lineage'));
      assert.isTrue(lineage.ok);
      const links = lineage.value as { kind: string; to: SessionKey }[];
      assert.isTrue(links.some(link => link.kind === 'subagent' && link.to.sessionId === spawned.sessionId));
      owner.client.send({ commandId: 'cancel-background-parent', input: parent, op: 'cancel', type: 'command' });
      assert.strictEqual(
        yield* until(() => owner.client.received.find(frame => frame.commandId === 'cancel-background-parent')?.status),
        'ok',
      );
      yield* watcher.session(
        parent,
        state =>
          state.session?.pendingClientRequest === undefined &&
          Object.values(state.subagents).some(child => child.pendingPermission),
      );
      owner.client.close();
      yield* watcher.session(parent, state => state.session === null && Object.keys(state.subagents).length === 0);
      const still = yield* watcher.session(peer, waiting);
      assert.strictEqual(still.session?.pendingPermission?.id, peerPending.session?.pendingPermission?.id);
    }).pipe(Effect.scoped),
  );

  it.live('shares an inline image by attachment ID across edits and window reconnects', () =>
    Effect.gen(function* () {
      const { open, port } = yield* hubWith('permission', { params: 'images=true' });
      const ref = yield* open;
      const first = yield* openWindow(port, 'upload');
      first.select(ref);
      const image = { data: 'aG9h', id: 'inline', mimeType: 'image/png', name: 'paste.png' };
      first.client.send({ commandId: 'image', input: { ...ref, image }, op: 'uploadImage', type: 'command' });
      assert.strictEqual(
        yield* until(() => first.client.received.find(frame => frame.commandId === 'image')?.status),
        'ok',
      );
      const { data: _, ...attachment } = image;
      for (const version of [0, 1]) {
        const commandId = `edit-${version}`;
        first.client.send({
          commandId,
          input: { ...ref, attachments: [attachment], text: `edit ${version}`, version },
          op: 'replaceDraft',
          type: 'command',
        });
        assert.strictEqual(
          yield* until(() => first.client.received.find(frame => frame.commandId === commandId)?.status),
          'ok',
        );
      }
      first.client.close();
      const second = yield* openWindow(port, 'upload');
      second.subscribe(ref);
      const { draft } = yield* second.session(ref, state => state.draft?.text === 'edit 1');
      assert.deepStrictEqual(draft?.attachments, [attachment]);
      second.client.send({ commandId: 'fetch', input: { ...ref, id: image.id }, op: 'getImage', type: 'command' });
      const result = yield* until(() => second.client.received.find(frame => frame.commandId === 'fetch'));
      assert.deepStrictEqual(result.image, image);
      second.client.send({
        commandId: 'send-image',
        input: { ...ref, version: draft!.version },
        op: 'send',
        type: 'command',
      });
      yield* second.session(ref, waiting);
    }).pipe(Effect.scoped),
  );

  it.effect('discards a partial Composer transfer and confirms Send after losing its acknowledgement', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission');
      const ref = yield* open;
      const before = yield* openWindow(port, 'reconnect');
      before.select(ref);
      before.subscribe(ref);
      yield* before.session(ref, state => state.session !== null && state.draft === null);
      const wire = JSON.stringify({
        commandId: 'partial',
        input: { ...ref, text: 'retain me', version: 0 },
        op: 'replaceDraft',
        type: 'command',
      });
      const split = Math.floor(wire.length / 2);
      before.client.send({
        commandId: 'partial',
        count: 2,
        data: wire.slice(0, split),
        index: 0,
        type: 'commandChunk',
      });
      before.client.close();
      const after = yield* openWindow(port, 'reconnect');
      after.subscribe(ref);
      yield* after.session(ref, state => state.session !== null && state.draft === null);
      after.client.send({ commandId: 'partial', count: 2, data: wire.slice(split), index: 1, type: 'commandChunk' });
      assert.strictEqual(
        yield* until(() => after.client.received.find(frame => frame.commandId === 'partial')?.status),
        'invalid',
      );
      for (const [index, data] of [wire.slice(0, split), wire.slice(split)].entries()) {
        after.client.send({ commandId: 'partial', count: 2, data, index, type: 'commandChunk' });
      }
      const { draft } = yield* after.session(ref, state => state.draft?.text === 'retain me');
      const committed = yield* Deferred.make<undefined>();
      const allowAcknowledgement = yield* Deferred.make<undefined>();
      const { sendDraft } = harness;
      Object.assign(harness, {
        sendDraft: ((input, ...args) =>
          sendDraft(
            {
              ...input,
              onAccepted: Deferred.succeed(committed, undefined).pipe(
                Effect.andThen(Deferred.await(allowAcknowledgement)),
                Effect.andThen(input.onAccepted ?? Effect.void),
              ),
            },
            ...args,
          )) satisfies typeof sendDraft,
      });
      after.client.send({
        commandId: 'submitted',
        input: { ...ref, version: draft!.version },
        op: 'send',
        type: 'command',
      });
      yield* Deferred.await(committed);
      after.client.close();
      yield* Effect.promise(() => after.client.waitClosed);
      assert.isFalse(after.client.received.some(frame => frame.commandId === 'submitted'));
      const resumed = yield* openWindow(port, 'reconnect');
      resumed.subscribe(ref);
      yield* Deferred.succeed(allowAcknowledgement, undefined);
      const accepted = yield* resumed.session(ref, waiting);
      const message = accepted.session?.transcript.items.find(item => item.kind === 'user_message');
      assert.deepStrictEqual(message?.acceptance, { commandId: 'submitted', draftVersion: draft!.version });
      const observer = yield* openWindow(port, 'observer');
      observer.subscribe(ref);
      yield* observer.session(ref, waiting);
      resumed.client.close();
      const released = yield* observer.session(ref, state => state.session === null);
      assert.deepStrictEqual(released.acceptedSends, [{ commandId: 'submitted', draftVersion: draft!.version }]);

      const reconnected = yield* openWindow(port, 'reconnect');
      reconnected.subscribe(ref);
      const recovered = yield* reconnected.session(ref, state => state.session === null);
      assert.deepStrictEqual(recovered.acceptedSends, released.acceptedSends);
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.effect('keeps an admitted Send through a reconnect before the Hub accepts it', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission');
      const ref = yield* open;
      const window = yield* openWindow(port, 'before-acceptance');
      window.select(ref);
      assert.strictEqual(
        (yield* window.command('draft', 'replaceDraft', { ...ref, text: 'Keep in flight', version: 0 })).status,
        'ok',
      );
      const preflight = yield* Deferred.make<undefined>();
      const allowAcceptance = yield* Deferred.make<undefined>();
      const { sendDraft } = harness;
      Object.assign(harness, {
        sendDraft: ((...args) =>
          Deferred.succeed(preflight, undefined).pipe(
            Effect.andThen(Deferred.await(allowAcceptance)),
            Effect.andThen(sendDraft(...args)),
          )) satisfies typeof sendDraft,
      });
      window.client.send({ commandId: 'send', input: { ...ref, version: 1 }, op: 'send', type: 'command' });
      yield* Deferred.await(preflight);
      window.client.close();
      yield* Effect.promise(() => window.client.waitClosed);
      const resumed = yield* openWindow(port, 'before-acceptance');
      resumed.subscribe(ref);
      const unconfirmed = yield* resumed.session(ref, state => state.draft?.version === 1);
      assert.isUndefined(unconfirmed.acceptedSends);
      yield* Deferred.succeed(allowAcceptance, undefined);
      const accepted = yield* resumed.session(ref, waiting);
      assert.deepStrictEqual(accepted.acceptedSends, [{ commandId: 'send', draftVersion: 1 }]);
    }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.live('uses the Bound Session for First Send and confirms a repeated First Send with the same ID', () =>
    Effect.gen(function* () {
      const { home, port } = yield* hubWith('permission');
      const cwd = join(home, 'workspace');
      const window = yield* openWindow(port, 'bound');
      window.client.send({
        commandId: 'bind',
        input: { cwd, launchTarget: TARGET },
        op: 'bindSession',
        type: 'command',
      });
      window.client.send({
        commandId: 'overlapping-bind',
        input: { cwd, launchTarget: TARGET },
        op: 'bindSession',
        type: 'command',
      });
      const bound = yield* until(() => window.client.received.find(frame => frame.commandId === 'bind'));
      const overlap = yield* until(() => window.client.received.find(frame => frame.commandId === 'overlapping-bind'));
      assert.strictEqual(overlap.status, 'refused');
      assert.strictEqual(bound.status, 'ok');
      const ref = bound.session as SessionKey;
      const send = {
        commandId: 'first-for-bound',
        input: { boundSessionId: ref.sessionId, cwd, launchTarget: TARGET, text: 'prompt the Bound Session' },
        op: 'firstSend',
        type: 'command',
      };
      window.client.send(send);
      window.client.send(send);
      yield* until(() =>
        window.client.received.find(frame => frame.commandId === send.commandId && frame.status === 'accepted'),
      );
      const duplicate = yield* until(() =>
        window.client.received.find(frame => frame.commandId === send.commandId && frame.status === 'already-accepted'),
      );
      assert.deepStrictEqual(duplicate.session, ref);
      window.subscribe(ref);
      const state = yield* window.session(ref, waiting);
      assert.strictEqual(state.session?.transcript.items.filter(item => item.kind === 'user_message').length, 1);
    }).pipe(Effect.scoped),
  );

  it.live('finishes First Send in the background when the window navigates during materialization', () =>
    Effect.gen(function* () {
      const { harness, home, open, port } = yield* hubWith('permission');
      const other = yield* open;
      const window = yield* openWindow(port, 'first-send-selection');
      const started = Deferred.makeUnsafe<undefined>();
      const resume = Deferred.makeUnsafe<undefined>();
      const { createSession } = harness;
      Object.assign(harness, {
        createSession: ((...args) =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(resume)),
            Effect.andThen(createSession(...args)),
          )) satisfies typeof createSession,
      });
      window.client.send({
        commandId: 'first-background',
        input: { cwd: join(home, 'workspace'), launchTarget: TARGET, text: 'Open in the background' },
        op: 'firstSend',
        type: 'command',
      });
      yield* Deferred.await(started);
      window.select(other);
      window.client.send({
        commandId: 'edit-other-session',
        input: { ...other, text: 'Keep showing this Session', version: 0 },
        op: 'replaceDraft',
        type: 'command',
      });
      assert.strictEqual(
        yield* until(() => window.client.received.find(frame => frame.commandId === 'edit-other-session')?.status),
        'ok',
      );
      yield* Deferred.succeed(resume, undefined);
      const accepted = yield* until(() => window.client.received.find(frame => frame.commandId === 'first-background'));
      assert.strictEqual(accepted.status, 'accepted');
      assert.isFalse(window.client.received.some(frame => frame.type === 'selectionChanged'));
      const created = accepted.session as SessionKey;
      window.subscribe(created);
      const pending = yield* window.session(created, waiting);
      assert.include(texts(pending), 'Open in the background');
      const resumed = yield* openWindow(port, 'first-send-selection');
      const restored = yield* until(() => resumed.client.received.find(frame => frame.type === 'windowRestored'));
      assert.deepStrictEqual(restored.selected, other);
    }).pipe(Effect.scoped),
  );

  it.live('keeps an accepted First Send receipt after Window expiry and suppresses replay after deletion', () =>
    Effect.gen(function* () {
      const { home, port } = yield* hubWith('permission');
      const window = yield* openWindow(port, 'first-send-expiry');
      const send = {
        commandId: 'first-send',
        input: { cwd: join(home, 'workspace'), launchTarget: TARGET, text: 'Open one Session' },
        op: 'firstSend',
        type: 'command',
      };
      window.client.send(send);
      const accepted = yield* until(() => window.client.received.find(frame => frame.commandId === send.commandId));
      assert.strictEqual(accepted.status, 'accepted');
      const ref = accepted.session as SessionKey;
      const peer = yield* openWindow(port, 'first-send-peer');
      peer.select(ref);
      peer.subscribe(ref);
      const pending = yield* peer.session(ref, waiting);
      window.client.close();
      yield* Effect.promise(() => window.client.waitClosed);
      yield* Effect.sleep('650 millis');

      const resumed = yield* openWindow(port, 'first-send-expiry');
      resumed.client.send(send);
      const duplicate = yield* until(() => resumed.client.received.find(frame => frame.commandId === send.commandId));
      assert.strictEqual(duplicate.status, 'already-accepted');
      assert.deepStrictEqual(duplicate.session, ref);

      peer.client.send({
        commandId: 'allow-first-send',
        input: { ...ref, interactionId: pending.session!.pendingPermission!.id, optionId: 'allow' },
        op: 'answerPermission',
        type: 'command',
      });
      yield* peer.session(ref, state => state.session?.pendingClientRequest === undefined);
      peer.client.send({ commandId: 'delete-first-send', input: ref, op: 'deleteSession', type: 'command' });
      const deleted = yield* until(() => peer.client.received.find(frame => frame.commandId === 'delete-first-send'));
      assert.strictEqual(deleted.status, 'ok');
      resumed.client.send(send);
      const replay = yield* until(() =>
        resumed.client.received.find(frame => frame.commandId === send.commandId && frame.status === 'refused'),
      );
      assert.isUndefined(replay.session);
    }).pipe(Effect.scoped),
  );

  it.live('preserves the transcript and draft until the confirmed cursor and merged images pass Rewind preflight', () =>
    Effect.gen(function* () {
      const { harness, home, port } = yield* hubWith('load-history', { params: 'rewind=true,context=true' });
      const window = yield* openWindow(port, 'rewind');
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      window.subscribe(ref);
      assert.strictEqual(
        (yield* window.command('import', 'importSession', { ...ref, cwd: join(home, 'workspace') })).status,
        'ok',
      );
      const state = yield* window.session(ref, latest => texts(latest).includes('Four.'));
      const message = state.session?.transcript.items.find(item => item.kind === 'user_message');
      assert.include(message?.text, '<context');
      const itemId = message!.id;
      const snapshot = () => harness.registry.get(backendHarnessSnapshotAtom(TARGET));
      const { transcript } = snapshot().sessions[ref.sessionId];
      const { cursorId } = rewindCursorForItem(transcript, itemId)!;
      const oldCursorId = 'replaced-cursor';
      const previousCursors = new Map(transcript.cursors);
      previousCursors.set(oldCursorId, previousCursors.get(cursorId)!);
      previousCursors.delete(cursorId);
      const setTranscript = (next: typeof transcript) => {
        updateHarnessSnapshot(harness.registry, TARGET, current => ({
          ...current,
          sessions: {
            ...current.sessions,
            [ref.sessionId]: { ...current.sessions[ref.sessionId], transcript: next },
          },
        }));
      };
      setTranscript({ ...transcript, cursors: previousCursors });
      yield* window.session(
        ref,
        latest => latest.session?.transcript.cursors.some(([id]) => id === oldCursorId) === true,
      );
      setTranscript(transcript);
      const path = join(home, 'changed.png');
      writeFileSync(path, 'image');
      const attachments = [{ id: 'path', mimeType: 'image/png', name: 'changed.png', uri: path }];
      assert.strictEqual(
        (yield* window.command('draft', 'replaceDraft', { ...ref, attachments, text: 'Keep me', version: 0 })).status,
        'ok',
      );
      const draft = snapshot().drafts?.[ref.sessionId];
      const rewind = (id: string, expectedCursor: string) =>
        window.command(id, 'rewind', { ...ref, itemId, cursorId: expectedCursor });
      const rewindCalls = () =>
        harness.registry
          .get(rpcWireLogAtom(TARGET))
          .filter(entry => entry.direction === 'out' && JSON.stringify(entry.message).includes('"_session/rewind"'));

      assert.strictEqual((yield* rewind('stale', oldCursorId)).status, 'refused');
      assert.strictEqual(snapshot().sessions[ref.sessionId].transcript, transcript);
      assert.strictEqual(snapshot().drafts?.[ref.sessionId], draft);
      assert.lengthOf(rewindCalls(), 0);

      truncateSync(path, IMAGE_ATTACH_MAX_BYTES_PER + 1);
      assert.strictEqual((yield* rewind('oversized', cursorId)).status, 'image-failed');
      assert.strictEqual(snapshot().sessions[ref.sessionId].transcript, transcript);
      assert.strictEqual(snapshot().drafts?.[ref.sessionId], draft);
      assert.lengthOf(rewindCalls(), 0);

      truncateSync(path, 5);
      assert.strictEqual((yield* rewind('rewind', cursorId)).status, 'ok');
      const rewound = yield* window.session(ref, latest => latest.draft?.text === 'Keep me\nWhat is 2+2?');
      assert.deepStrictEqual(rewound.draft?.attachments, attachments);
      assert.lengthOf(rewindCalls(), 1);
    }).pipe(Effect.scoped),
  );

  it.live('refuses a second Confirm until load settles and creates a Workspace Project only on success', () =>
    Effect.gen(function* () {
      const loading = Deferred.makeUnsafe<undefined>();
      const finish = Deferred.makeUnsafe<undefined>();
      const { home, port } = yield* hubWith('load-history', {
        beforeMcpBind: sessionId =>
          sessionId === 'history-session-1'
            ? Deferred.succeed(loading, undefined).pipe(Effect.andThen(Deferred.await(finish)))
            : Effect.void,
      });
      const cwd = join(home, 'workspace');
      const workspaceProjectCwd = join(home, 'repo');
      const ref = { launchTarget: TARGET, sessionId: 'history-session-1' };
      const first = yield* openWindow(port, 'confirm-first');
      const second = yield* openWindow(port, 'confirm-second');
      assert.strictEqual(
        (yield* first.command('bad-folder', 'importSession', {
          ...ref,
          cwd: join(home, 'missing'),
          workspaceProjectCwd,
        })).status,
        'refused',
      );
      const confirm = first.command('confirm', 'importSession', { ...ref, cwd, workspaceProjectCwd });
      yield* Deferred.await(loading);
      assert.strictEqual(
        (yield* second.command('duplicate', 'importSession', { ...ref, cwd, workspaceProjectCwd })).status,
        'refused',
      );
      assert.deepStrictEqual(yield* second.store('before-projects', 'listProjects', {}), []);
      assert.deepStrictEqual(yield* second.store('before-rows', 'listTrackedSessions', { launchTarget: TARGET }), []);
      yield* Deferred.succeed(finish, undefined);
      assert.strictEqual((yield* confirm).status, 'ok');
      const projects = yield* second.store<readonly StoreProject[]>('after-projects', 'listProjects', {});
      const [row] = yield* second.store<readonly StoreTrackedSession[]>('after-rows', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      assert.strictEqual(projects.find(project => project.id === row.projectId)?.cwd, workspaceProjectCwd);
    }).pipe(Effect.scoped),
  );

  it.live.each(['removed', 're-picked'])(
    'refuses Import if its destination Workspace file is %s during replay',
    change =>
      Effect.gen(function* () {
        const loading = Deferred.makeUnsafe<undefined>();
        const finish = Deferred.makeUnsafe<undefined>();
        const { home, port } = yield* hubWith('load-history', {
          beforeMcpBegin: () => Deferred.succeed(loading, undefined).pipe(Effect.andThen(Deferred.await(finish))),
        });
        const cwd = join(home, 'workspace');
        const workspaceFile = join(home, 'original.code-workspace');
        const contents = JSON.stringify({ folders: [{ path: cwd }] });
        writeFileSync(workspaceFile, contents);
        const first = yield* openWindow(port, 'import-workspace');
        const second = yield* openWindow(port, 'edit-workspace');
        const project = yield* first.store<StoreProject>('project', 'createProject', {
          _tag: 'workspace',
          name: 'Import destination',
          workspaceFile,
        });
        const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
        first.subscribe(ref);
        const confirm = first.command('confirm', 'importSession', {
          ...ref,
          cwd,
          projectId: project.id,
          workspaceFile,
        });
        yield* Deferred.await(loading);
        if (change === 'removed') {
          unlinkSync(workspaceFile);
        } else {
          const replacement = join(home, 'replacement.code-workspace');
          writeFileSync(replacement, contents);
          yield* second.store('re-pick', 'setProjectWorkspaceFile', { id: project.id, workspaceFile: replacement });
        }
        yield* Deferred.succeed(finish, undefined);
        assert.strictEqual((yield* confirm).status, 'refused');
        assert.deepStrictEqual(yield* second.store('rows', 'listTrackedSessions', { launchTarget: TARGET }), []);
        yield* first.session(ref, state => state.session === null);
        assert.isFalse(first.client.received.some(frame => frame.type === 'selectionChanged'));
      }).pipe(Effect.scoped),
  );

  it.live('keeps an independent Tracked session that arrives during Import replay', () =>
    Effect.gen(function* () {
      const loading = Deferred.makeUnsafe<undefined>();
      const finish = Deferred.makeUnsafe<undefined>();
      const { home, port } = yield* hubWith('load-history', {
        beforeMcpBegin: () => Deferred.succeed(loading, undefined).pipe(Effect.andThen(Deferred.await(finish))),
        params: 'replayInfo=true',
      });
      const ref = { launchTarget: TARGET, sessionId: 'history-session-1' };
      const cwd = join(home, 'workspace');
      const first = yield* openWindow(port, 'import-independent');
      const second = yield* openWindow(port, 'track-independent');
      first.client.send({ feed: { kind: 'summary' }, type: 'subscribe' });
      const confirm = first.command('confirm', 'importSession', {
        ...ref,
        cwd,
        listed: { title: 'Listed' },
        workspaceProjectCwd: join(home, 'repo'),
      });
      yield* Deferred.await(loading);
      const { session } = yield* second.store<{ session: StoreTrackedSession }>('track', 'createTrackedSession', {
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'unknown',
        record: { cwd, sessionId: ref.sessionId, title: 'Independent title' },
      });
      yield* first.summary(state => JSON.stringify(state).includes('Independent title'));
      yield* Deferred.succeed(finish, undefined);
      assert.strictEqual((yield* confirm).status, 'ok');
      const rows = yield* second.store<readonly StoreTrackedSession[]>('rows', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      assert.deepStrictEqual(rows, [session]);
      assert.deepStrictEqual(yield* second.store('projects', 'listProjects', {}), []);
      const latest = yield* first.summary(
        state => state.providers[TARGET].sessions[ref.sessionId]?.status === 'active',
      );
      assert.include(JSON.stringify(latest), 'Independent title');
    }).pipe(Effect.scoped),
  );

  it.live('drops an uncommitted import on last attachment expiry and lets another window retry', () =>
    Effect.gen(function* () {
      const loading = Deferred.makeUnsafe<undefined>();
      const revoked: string[] = [];
      let blockFirst = true;
      const { home, port } = yield* hubWith('load-history', {
        beforeMcpBind: sessionId =>
          Effect.suspend(() => {
            if (sessionId !== 'history-session-1' || !blockFirst) return Effect.void;
            blockFirst = false;
            return Deferred.succeed(loading, undefined).pipe(Effect.andThen(Effect.never));
          }),
        revoked,
      });
      const ref = { launchTarget: TARGET, sessionId: 'history-session-1' };
      const input = { ...ref, cwd: join(home, 'workspace'), workspaceProjectCwd: join(home, 'repo') };
      const first = yield* openWindow(port, 'orphan-import');
      first.client.send({ commandId: 'confirm', input, op: 'importSession', type: 'command' });
      yield* Deferred.await(loading);
      first.client.close();
      yield* until(() => (revoked.includes(ref.sessionId) ? true : undefined));
      const second = yield* openWindow(port, 'retry-import');
      assert.deepStrictEqual(yield* second.store('projects', 'listProjects', {}), []);
      assert.deepStrictEqual(yield* second.store('rows', 'listTrackedSessions', { launchTarget: TARGET }), []);
      assert.strictEqual((yield* second.command('retry', 'importSession', input)).status, 'ok');
    }).pipe(Effect.scoped),
  );

  it.live('lists and imports an ACP Session, then forks it with tracked lineage', () =>
    Effect.gen(function* () {
      const { home, port } = yield* hubWith('load-history', { params: 'imports=true,replayInfo=true' });
      const cwd = join(home, 'workspace');
      const extra = join(home, 'extra');
      mkdirSync(extra);
      const workspaceFile = join(home, 'project.code-workspace');
      writeFileSync(workspaceFile, JSON.stringify({ folders: [{ path: cwd }, { path: extra }] }));
      const window = yield* openWindow(port, 'import');
      const request = (commandId: string, op: string, input: object) => {
        window.client.send({ commandId, input, op, type: 'command' });
        return until(() => window.client.received.find(frame => frame.commandId === commandId));
      };
      const list = yield* request('list', 'listImportSessions', { cwd, launchTarget: TARGET });
      assert.strictEqual(list.status, 'ok');
      assert.deepStrictEqual((list.importPage as { sessions: unknown[] }).sessions, [
        { cwd, sessionId: 'history-session-1' },
      ]);
      const ref: SessionKey = { launchTarget: TARGET, sessionId: 'history-session-1' };
      const imported = yield* request('import', 'importSession', {
        ...ref,
        additionalDirectories: [extra],
        cwd,
        listed: {
          _meta: {
            jetbrains: { air: { archived: true, forkedFrom: 'original', lastPromptAt: '2025-03-01T12:00:00Z' } },
          },
          title: 'Listed title',
          updatedAt: '2025-03-01T12:00:00Z',
        },
        workspaceFile,
      });
      assert.strictEqual(imported.status, 'ok');
      const [importRow] = yield* window.store<readonly StoreTrackedSession[]>('import-row', 'listTrackedSessions', {
        launchTarget: TARGET,
      });
      assert.include(decodeHistoryEntry(importRow.payload), {
        lastPromptTime: '2025-03-01T12:00:00Z',
        title: 'Replayed title',
        updatedAt: '2025-03-02T12:00:00Z',
      });
      assert.isUndefined(decodeHistoryEntry(importRow.payload).archived);
      const importedLinks = yield* window.store<readonly { kind: string; from: SessionKey }[]>(
        'import-lineage',
        'listSessionLinks',
        ref,
      );
      assert.includeDeepMembers(
        importedLinks.map(({ kind, from }) => ({ kind, from })),
        [{ kind: 'fork', from: { launchTarget: TARGET, sessionId: 'original' } }],
      );
      window.subscribe(ref);
      const importedState = yield* window.session(ref, state => texts(state).includes('Four.'));
      assert.deepStrictEqual(importedState.session?.additionalDirectories, [extra]);
      assert.strictEqual(importedState.session?.workspaceFile, workspaceFile);
      const forked = yield* request('fork', 'forkSession', { ...ref, additionalDirectories: [], cwd });
      assert.strictEqual(forked.status, 'ok');
      const child = forked.session as SessionKey;
      window.subscribe(child);
      const forkedState = yield* window.session(child, state => texts(state).includes('Four.'));
      assert.isUndefined(forkedState.session?.additionalDirectories);
      assert.isTrue(forkedState.session?.directoriesEdited);
      window.client.send({ input: ref, op: 'listSessionLinks', requestId: 'lineage', type: 'store' });
      const links = yield* until(() => window.client.received.find(frame => frame.requestId === 'lineage'));
      assert.isTrue((links.value as { kind: string }[]).some(link => link.kind === 'fork'));
    }).pipe(Effect.scoped),
  );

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

  it.live('cancels a native child through its ACP grant while the parent turn stays live', () =>
    Effect.gen(function* () {
      const { harness, open, port } = yield* hubWith('permission');
      const parent = yield* open;
      const window = yield* openWindow(port, 'native-cancel');
      window.select(parent);
      window.subscribe(parent);
      yield* harness.prompt(parent, 'go').pipe(Effect.forkScoped);
      yield* window.session(parent, waiting);
      const childId = 'native-cancel-child';
      updateHarnessSnapshot(harness.registry, TARGET, current => ({
        ...current,
        subagents: {
          [childId]: {
            ...initialSubagentSnapshot(childId, parent.sessionId),
            capabilities: { cancel: {} },
            state: { state: 'running' },
          },
        },
      }));
      window.client.send({
        commandId: 'cancel-child',
        input: { launchTarget: TARGET, sessionId: childId },
        op: 'cancel',
        type: 'command',
      });
      const result = yield* until(() => window.client.received.find(frame => frame.commandId === 'cancel-child'));
      assert.strictEqual(result.status, 'ok');
      const cancellations = harness.registry
        .get(rpcWireLogAtom(TARGET))
        .map(entry => JSON.stringify(entry.message))
        .filter(wire => wire.includes('session/cancel'));
      assert.lengthOf(cancellations, 1);
      assert.include(cancellations[0], childId);
      assert.isDefined(
        harness.registry.get(backendHarnessSnapshotAtom(TARGET)).sessions[parent.sessionId]?.pendingPermission,
      );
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
          addCreatedSession(
            current,
            { cwd: home, result: { sessionId: ref.sessionId } },
            { cwd: home, sessionId: ref.sessionId },
          ),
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
