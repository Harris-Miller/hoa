import { join } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Notifier } from '@lib/context-services';
import type { HostServices } from '@lib/context-services';
import { readCommandCatalogCache, readConfigOptionIndexCache, writeCommandCatalogCache } from '@lib/hoa-home';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import type { Tracer } from 'effect';
import { Effect, Layer, Option } from 'effect';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { vi } from 'vitest';

import fixture from '../../fixtures/claude_subagent_session_updates.json' with { type: 'json' };
import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import { toLaunchTarget } from '../host/agentLaunchTarget.ts';
import type { ConfigOptionIndex } from '../host/configProbe.ts';
import { addChildMirror, addChildRowToRootEntry } from '../host/harnessStateTransitions.ts';
import type { BackendConnectionReports } from '../host/sessionRpc.ts';
import { getPromptSpan, sendPrompt } from '../host/sessionRpc.ts';
import { buildLegacySubagentResult as buildSubagentResult } from '../host/subagentResult.testing.ts';
import type { SubagentResult } from '../host/subagentResult.ts';
import { commandCatalogAtom, configOptionIndexAtom } from './backendState.atoms.ts';
import { connectFakeAgent, enableProviders, installFakeAgent } from './fakeAgent.testing.ts';
import { STREAM_FLUSH_WINDOW_MS } from './harnessChunkBuffer.ts';
import { makeHarnessEventFold } from './harnessEventFold.ts';
import { backendHarnessSnapshotAtom, updateHarnessSnapshot } from './harnessSnapshot.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { rpcWireLogAtom } from './rpcWireLog.ts';
import { userSettingsDocumentAtom } from './userSettings/userSettingsDocument.atoms.ts';
import {
  editVirtual,
  ensureVirtual,
  sendVirtual,
  setVirtualConfigOption,
  setVirtualLaunchTarget,
  virtualMaterializingAtom,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';

const LT = 'codex-acp' as const;
const CHILD = 'p1:replay-subagent:toolu_A';
const [spawn] = fixture;

const setup = Effect.fnUntraced(function* () {
  const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), r =>
    Effect.sync(() => {
      r.dispose();
    }),
  );
  const store = new Map<string, MapFsEntry>();
  const notified: { readonly body: string; readonly title: string }[] = [];
  const forked: Effect.Effect<unknown, never, HostServices>[] = [];
  const fold = makeHarnessEventFold({
    setModelPickerPrefs: () => undefined,
    launchTarget: LT,
    registry,
    runFork: effect => {
      forked.push(effect);
    },
  });
  const layer = Layer.mergeAll(
    mockHostLayer,
    mapFsTestServices(store),
    Layer.succeed(Notifier, {
      isWindowFocused: Effect.succeed(false),
      playSound: Effect.void,
      notify: ({ body, title }) =>
        Effect.sync(() => {
          notified.push({ body, title });
        }),
      supported: 'os',
    }),
  );
  /** Run every consequence the fold forked so far, against the in-memory host. */
  const drain = Effect.suspend(() => Effect.forEach(forked.splice(0), effect => effect, { discard: true })).pipe(
    Effect.provide(layer),
  );
  const snapshot = () => registry.get(backendHarnessSnapshotAtom(LT));
  const forkedCount = () => forked.length;
  return { drain, fold, forkedCount, layer, notified, registry, snapshot, store };
});

/** Minimal fake agent whose `session/new` answers with `sessionId`; released (with `reports`) when the scope closes. */
const fakeSessionNew = (sessionId: string, reports?: BackendConnectionReports) =>
  connectFakeAgent(LT, { agent: { 'session/new': () => Effect.succeed({ sessionId }) } }, reports);

/** Selected Virtual on `/a` + this launch target (+ `model`), seeded through the Virtual session verbs while not usable. */
const seedVirtual = Effect.fnUntraced(function* (h: Effect.Success<ReturnType<typeof setup>>, model?: string) {
  enableProviders(h.registry, [LT]);
  yield* ensureVirtual(h.registry, { cwd: '/a' });
  yield* setVirtualLaunchTarget(h.registry, LT);
  if (model !== undefined) {
    yield* setVirtualConfigOption(h.registry, { configId: 'model', launchTarget: LT, type: 'select', value: model });
  }
});

describe('Harness event fold: recovery', () => {
  it.effect('restores tracked rows only after the provider becomes usable', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      const row = { cwd: join('project', 'saved'), sessionId: 's1', title: 'Saved', archived: true as const };
      updateHarnessSnapshot(h.registry, LT, current => ({ ...current, sessionHistory: [row] }));
      updateHarnessSnapshot(h.registry, 'claude-agent-acp', current => ({ ...current, sessionHistory: [row] }));
      h.fold.onConnectionLost();
      h.fold.onPhase('error', { _tag: 'NotSignedIn', message: 'Sign in' });
      assert.deepStrictEqual(h.snapshot().sessionHistory, [{ ...row, unavailable: true }]);
      h.fold.onPhase('connecting');
      h.fold.onPhase('initialized');
      assert.deepStrictEqual(h.snapshot().sessionHistory, [{ ...row, unavailable: true }]);
      h.fold.onPhase('usable');
      assert.deepStrictEqual(h.snapshot().sessionHistory, [row]);
      assert.deepStrictEqual(h.registry.get(backendHarnessSnapshotAtom('claude-agent-acp')).sessionHistory, [row]);
    }),
  );
});

describe('Harness event fold: session/update', () => {
  it.effect('usage_update sets the session usage in memory only', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      updateHarnessSnapshot(h.registry, LT, current => ({
        ...current,
        sessions: { s1: initialSessionSnapshot('s1', 'active') },
      }));

      h.fold.onSessionUpdate('s1', {
        cost: { amount: 0.5, currency: 'USD' },
        sessionUpdate: 'usage_update',
        size: 200,
        used: 20,
      });
      yield* h.drain;

      const usage = { cost: { amount: 0.5, currency: 'USD' }, size: 200, used: 20 };
      assert.deepStrictEqual(h.snapshot().sessions.s1.usage, usage);
      assert.strictEqual(h.store.size, 0);
    }),
  );

  it.effect('a message chunk for an unseen id seeds its transcript', () =>
    Effect.gen(function* () {
      vi.useFakeTimers();
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          vi.useRealTimers();
        }),
      );
      const h = yield* setup();

      h.fold.onSessionUpdate('s1', { content: { text: 'hello', type: 'text' }, sessionUpdate: 'agent_message_chunk' });
      // Held for the streaming window, then published (see harnessChunkBuffer).
      vi.advanceTimersByTime(STREAM_FLUSH_WINDOW_MS);
      yield* h.drain;

      const { items } = h.snapshot().sessions.s1.transcript;
      assert.strictEqual(items.length, 1);
      assert.deepInclude(items[0], { kind: 'agent_message', text: 'hello' });
      assert.strictEqual(h.store.size, 0);
    }).pipe(Effect.scoped),
  );

  it.effect('session_info_update retitles the Session History entry', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      updateHarnessSnapshot(h.registry, LT, current => ({
        ...current,
        sessionHistory: [{ cwd: '/proj', sessionId: 's1', title: 'Old' }],
        sessions: { s1: initialSessionSnapshot('s1', 'active') },
      }));

      h.fold.onSessionUpdate('s1', { sessionUpdate: 'session_info_update', title: 'New' });
      yield* h.drain;

      assert.deepStrictEqual(h.snapshot().sessionHistory, [{ cwd: '/proj', sessionId: 's1', title: 'New' }]);
    }),
  );
});

describe('Harness event fold: command catalog', () => {
  const advertise = (names: readonly string[]) => ({
    availableCommands: names.map(name => ({ description: `d-${name}`, name })),
    sessionUpdate: 'available_commands_update',
  });

  it.effect('merges advertised commands into the catalog atom and persists them, never expiring old ones', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      h.fold.onSessionUpdate('s1', advertise(['a', '$b']));
      h.fold.onSessionUpdate('s1', advertise(['c']));
      yield* h.drain;
      assert.deepStrictEqual(
        h.registry.get(commandCatalogAtom(LT)).commands.map(command => command.name),
        ['a', '$b', 'c'],
      );
      const cached = yield* readCommandCatalogCache(toLaunchTarget(LT)).pipe(Effect.provide(h.layer));
      assert.deepStrictEqual(Option.getOrThrow(cached), h.registry.get(commandCatalogAtom(LT)));
    }),
  );

  it.effect('keeps older cached entries when an update lands before hydration', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      yield* writeCommandCatalogCache(toLaunchTarget(LT), { commands: [{ isSkill: false, name: 'old' }] }).pipe(
        Effect.provide(h.layer),
      );
      h.fold.onSessionUpdate('s1', advertise(['fresh']));
      yield* h.drain;
      const cached = yield* readCommandCatalogCache(toLaunchTarget(LT)).pipe(Effect.provide(h.layer));
      assert.deepStrictEqual(
        Option.getOrThrow(cached)
          .commands.map(command => command.name)
          .toSorted(),
        ['fresh', 'old'],
      );
    }),
  );

  it.effect('does not write again when nothing changed', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      h.fold.onSessionUpdate('s1', advertise(['a']));
      yield* h.drain;
      const before = h.registry.get(commandCatalogAtom(LT));
      h.fold.onSessionUpdate('s1', advertise(['a']));
      assert.strictEqual(h.registry.get(commandCatalogAtom(LT)), before);
      assert.strictEqual(h.forkedCount(), 0);
    }),
  );
});

describe('Harness event fold: subagent link', () => {
  it.effect('migrates a stray root and parents the child under the root prompt span', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      updateHarnessSnapshot(h.registry, LT, current => ({
        ...current,
        sessions: { [CHILD]: initialSessionSnapshot(CHILD, 'active'), p1: initialSessionSnapshot('p1', 'active') },
      }));
      const spans: { child?: Tracer.AnySpan; root?: Tracer.AnySpan } = {};
      yield* installFakeAgent([], {
        duringPrompt: Effect.sync(() => {
          h.fold.onSessionUpdate('p1', spawn.update);
          spans.child = getPromptSpan(LT, CHILD);
          spans.root = getPromptSpan(LT, 'p1');
        }),
      });

      yield* sendPrompt(LT, 'p1', []);
      yield* h.drain;

      assert.notProperty(h.snapshot().sessions, CHILD);
      assert.strictEqual(h.snapshot().subagents[CHILD].parentSessionId, 'p1');
      assert.isDefined(spans.root);
      assert.strictEqual(spans.child, spans.root);
      assert.isUndefined(getPromptSpan(LT, CHILD));
    }),
  );
});

describe('Harness event fold: Restored subagent', () => {
  const result = (overrides: Partial<SubagentResult> = {}): SubagentResult => ({
    body: 'Hello, World!',
    config: { effort: 'low', model: 'haiku' },
    description: 'Delayed greeting',
    id: 'c1',
    launchTarget: 'claude-agent-acp',
    status: 'completed',
    task: 'Say hello',
    ...overrides,
  });
  /** A Hub tool call replayed the Codex way: the result only as `rawOutput`. */
  const replay = (h: Effect.Success<ReturnType<typeof setup>>, toolCallId: string, tool: string, text: string) => {
    h.fold.onSessionUpdate('p1', {
      sessionUpdate: 'tool_call',
      status: 'completed',
      title: `mcp__hoa_hub__${tool}`,
      toolCallId,
    });
    h.fold.onSessionUpdate('p1', {
      rawOutput: [{ text, type: 'input_text' }],
      sessionUpdate: 'tool_call_update',
      status: 'completed',
      toolCallId,
    });
  };
  const rows = (h: Effect.Success<ReturnType<typeof setup>>) =>
    h.snapshot().sessions.p1.transcript.items.filter(item => item.kind === 'subagent');

  it.effect('rebuilds a read-only spawned subagent from a replayed result', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      replay(h, 't1', 'spawn_subagent', buildSubagentResult(result()));
      const child = h.snapshot().subagents.c1;
      assert.deepInclude(child, {
        kind: 'spawned',
        launchTarget: 'claude-agent-acp',
        name: 'Delayed greeting',
        task: 'Say hello',
      });
      assert.deepStrictEqual(child.state, { state: 'completed' });
      assert.deepStrictEqual(child.kind === 'spawned' ? child.restored : undefined, {
        config: { effort: 'low', model: 'haiku' },
      });
      assert.isUndefined(child.capabilities);
      assert.deepInclude(child.transcript.items[0], { kind: 'agent_message', text: 'Hello, World!' });
      assert.strictEqual(rows(h).length, 1);
    }),
  );

  it.effect('a running result is unknown; a later wait result finishes it without a second row', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      replay(h, 't1', 'spawn_subagent', buildSubagentResult(result({ body: 'note', status: 'running' })));
      assert.deepStrictEqual(h.snapshot().subagents.c1.state, { state: 'unknown' });
      assert.strictEqual(h.snapshot().subagents.c1.transcript.items.length, 0);
      replay(h, 't2', 'wait_subagent', buildSubagentResult(result()));
      assert.deepStrictEqual(h.snapshot().subagents.c1.state, { state: 'completed' });
      assert.strictEqual(rows(h).length, 1);
      // Never downgraded.
      replay(h, 't3', 'wait_subagent', buildSubagentResult(result({ body: '', status: 'running' })));
      assert.deepStrictEqual(h.snapshot().subagents.c1.state, { state: 'completed' });
    }),
  );

  it.effect('records failed and cancelled children', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      replay(h, 't1', 'spawn_subagent', buildSubagentResult(result({ body: 'boom', status: 'failed' })));
      replay(h, 't2', 'spawn_subagent', buildSubagentResult(result({ id: 'c2', status: 'cancelled' })));
      assert.deepStrictEqual(h.snapshot().subagents.c1.state, { error: 'boom', state: 'failed' });
      assert.deepStrictEqual(h.snapshot().subagents.c2.state, { state: 'cancelled' });
    }),
  );

  it.effect('never overrides a live mirror, and skips an unknown launch target', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      updateHarnessSnapshot(h.registry, LT, current =>
        addChildRowToRootEntry(
          addChildMirror(current, {
            childId: 'c1',
            launchTarget: 'claude-agent-acp',
            name: 'live',
            parentId: 'p1',
            task: 'Say hello',
          }),
          'p1',
          'c1',
        ),
      );
      replay(h, 't1', 'spawn_subagent', buildSubagentResult(result()));
      replay(h, 't2', 'spawn_subagent', buildSubagentResult(result({ id: 'c2', launchTarget: 'nope' })));
      assert.strictEqual(h.snapshot().subagents.c1.name, 'live');
      assert.deepStrictEqual(h.snapshot().subagents.c1.state, { state: 'running' });
      assert.notProperty(h.snapshot().subagents, 'c2');
    }),
  );
});

describe('Harness event fold: pending interactions', () => {
  it.effect('a permission request becomes pending on the root session and raises one Attention event', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      updateHarnessSnapshot(h.registry, LT, current => ({
        ...current,
        sessionHistory: [{ cwd: '/proj', sessionId: 's1', title: 'My chat' }],
        sessions: { s1: initialSessionSnapshot('s1', 'active') },
      }));

      h.fold.onPermissionRequest('s1', {} as never, () => undefined);
      yield* h.drain;

      assert.strictEqual(h.snapshot().sessions.s1.pendingPermission?.sessionId, 's1');
      assert.deepStrictEqual(h.notified, [{ body: 'Needs permission', title: 'My chat' }]);
    }),
  );

  it.effect('an elicitation for a subagent becomes pending on the child and names it in the Attention event', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      updateHarnessSnapshot(h.registry, LT, current => ({
        ...current,
        sessionHistory: [{ cwd: '/proj', sessionId: 'p1', title: 'My chat' }],
        sessions: { p1: initialSessionSnapshot('p1', 'active') },
      }));
      h.fold.onSessionUpdate('p1', spawn.update);

      h.fold.onElicitationCreate(CHILD, {}, () => undefined);
      yield* h.drain;

      assert.strictEqual(h.snapshot().subagents[CHILD].pendingElicitation?.sessionId, CHILD);
      assert.notProperty(h.snapshot().sessions, CHILD);
      assert.deepStrictEqual(h.notified, [{ body: 'Needs input', title: 'My chat · Reply alpha' }]);
    }),
  );

  it.effect('the Attention event honors the in-memory User settings', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      h.registry.set(userSettingsDocumentAtom, AsyncResult.success({ notificationsEnabled: false }));
      updateHarnessSnapshot(h.registry, LT, current => ({
        ...current,
        sessions: { s1: initialSessionSnapshot('s1', 'active') },
      }));

      h.fold.onPermissionRequest('s1', {} as never, () => undefined);
      yield* h.drain;

      assert.strictEqual(h.snapshot().sessions.s1.pendingPermission?.sessionId, 's1');
      assert.deepStrictEqual(h.notified, []);
    }),
  );
});

describe('Harness event fold: bootstrap reports', () => {
  it.effect('usable and error clear the Sign in URL; error records the failure', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      h.fold.onPhase('signing-in');
      h.fold.onAntigravityAuthUrl?.('https://auth.example');
      assert.strictEqual(h.snapshot().antigravityAuthUrl, 'https://auth.example');

      h.fold.onPhase('usable');
      assert.strictEqual(h.snapshot().phase, 'usable');
      assert.isUndefined(h.snapshot().antigravityAuthUrl);

      h.fold.onAntigravityAuthUrl?.('https://auth.example');
      h.fold.onPhase('error', { _tag: 'NotSignedIn', message: 'Sign in' });
      assert.strictEqual(h.snapshot().phase, 'error');
      assert.deepStrictEqual(h.snapshot().failure, { _tag: 'NotSignedIn', message: 'Sign in' });
      assert.isUndefined(h.snapshot().antigravityAuthUrl);
      yield* h.drain;
    }),
  );

  it.effect('usable with the Virtual blob on this launch target Binds it', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      yield* fakeSessionNew('bound');
      yield* seedVirtual(h);
      assert.isUndefined(h.registry.get(virtualSessionAtom)?.sessionId);

      h.fold.onPhase('usable');
      yield* h.drain;

      assert.strictEqual(h.registry.get(virtualSessionAtom)?.sessionId, 'bound');
      assert.strictEqual(h.snapshot().sessions.bound.status, 'active');
    }).pipe(Effect.scoped),
  );

  it.effect('initialize result and wire messages land on the snapshot', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      h.fold.onInitializeResult({ _meta: { steering: { supported: true } }, protocolVersion: 1 });
      h.fold.onRpcMessage('out', { method: 'initialize' });
      h.fold.onRpcMessage('in', { result: {} });

      assert.strictEqual(h.snapshot().phase, 'initialized');
      assert.deepStrictEqual(h.snapshot().initializeResult, {
        _meta: { steering: { supported: true } },
        protocolVersion: 1,
      });
      assert.isTrue(h.snapshot().agentCapabilities.steeringSupported);
      assert.deepStrictEqual(
        h.registry.get(rpcWireLogAtom(LT)).map(({ direction, message }) => ({ direction, message })),
        [
          { direction: 'out', message: { method: 'initialize' } },
          { direction: 'in', message: { result: {} } },
        ],
      );
      yield* h.drain;
    }),
  );
});

describe('Harness event fold: Connection lost', () => {
  it.effect('sessions inactive, pendings cancelled, history unavailable, wire log kept', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      const permission: unknown[] = [];
      const elicitation: unknown[] = [];
      updateHarnessSnapshot(h.registry, LT, current => ({
        ...current,
        phase: 'ready',
        sessionHistory: [{ cwd: '/proj', sessionId: 's1', title: 'My chat' }],
        sessions: { s1: initialSessionSnapshot('s1', 'active') },
      }));
      h.fold.onRpcMessage('out', { method: 'session/prompt' });
      h.fold.onPermissionRequest('s1', {} as never, response => {
        permission.push(response);
      });
      h.fold.onElicitationCreate('s1', {}, response => {
        elicitation.push(response);
      });

      h.fold.onConnectionLost();
      yield* h.drain;

      const { phase, sessionHistory, sessions } = h.snapshot();
      assert.strictEqual(sessions.s1.status, 'inactive');
      assert.isUndefined(sessions.s1.pendingPermission);
      assert.isUndefined(sessions.s1.pendingElicitation);
      assert.deepStrictEqual(permission, [{ outcome: { outcome: 'cancelled' } }]);
      assert.deepStrictEqual(elicitation, [{ action: 'cancel' }]);
      assert.deepStrictEqual(sessionHistory, [{ cwd: '/proj', sessionId: 's1', title: 'My chat', unavailable: true }]);
      assert.deepStrictEqual(
        h.registry.get(rpcWireLogAtom(LT)).map(({ message }) => message),
        [{ method: 'session/prompt' }],
      );
      assert.strictEqual(phase, 'connecting');
    }),
  );

  it.effect('unbinds the Virtual session but keeps draft, launch target and Config', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      yield* seedVirtual(h, 'gpt');
      h.fold.onPhase('usable');
      yield* h.drain;
      const bound = h.registry.get(virtualSessionAtom);
      assert.strictEqual(bound?.sessionId, 'bound-1');

      h.fold.onConnectionLost();
      yield* h.drain;

      const after = h.registry.get(virtualSessionAtom);
      assert.isUndefined(after?.sessionId);
      assert.strictEqual(after?.launchTarget, LT);
      assert.strictEqual(after?.cwd, '/a');
      assert.strictEqual(after?.draft, bound?.draft);
      assert.deepStrictEqual(after?.configValues, bound?.configValues);
      assert.notProperty(h.snapshot().sessions, 'bound-1');
      assert.deepStrictEqual(calls, ['new']);
    }),
  );

  it.effect('leaves a Virtual session Bound on another launch target alone', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      const other = makeHarnessEventFold({
        setModelPickerPrefs: () => undefined,
        launchTarget: 'claude-agent-acp',
        registry: h.registry,
        runFork: () => undefined,
      });
      yield* fakeSessionNew('bound');
      yield* seedVirtual(h);
      h.fold.onPhase('usable');
      yield* h.drain;
      const bound = h.registry.get(virtualSessionAtom);
      assert.strictEqual(bound?.sessionId, 'bound');

      other.onConnectionLost();

      assert.strictEqual(h.registry.get(virtualSessionAtom), bound);
      assert.strictEqual(h.snapshot().sessions.bound.status, 'active');
    }),
  );

  it.effect('leaves the Bound Virtual session alone under the Lifecycle lock (Materialize owns it)', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      const calls: string[] = [];
      const during: { inSnapshot?: boolean; locked?: boolean; sessionId?: string } = {};
      yield* installFakeAgent(calls, {
        duringSetConfig: Effect.sync(() => {
          h.fold.onConnectionLost();
          during.locked = h.registry.get(virtualMaterializingAtom);
          during.sessionId = h.registry.get(virtualSessionAtom)?.sessionId;
          during.inSnapshot = 'bound-1' in h.snapshot().sessions;
        }),
      });
      yield* seedVirtual(h, 'o1');
      yield* editVirtual(h.registry, { draft: 'hello' });
      h.fold.onPhase('usable');
      yield* h.drain;
      assert.strictEqual(h.registry.get(virtualSessionAtom)?.sessionId, 'bound-1');

      // The session died mid-Materialize: the Send fails, the blob keeps its draft and forgets the dead id.
      const error = yield* Effect.flip(sendVirtual(h.registry, () => Effect.void).pipe(Effect.provide(h.layer)));
      yield* h.drain;

      assert.strictEqual(error._tag, 'ProviderUnavailable');
      assert.deepStrictEqual(during, { inSnapshot: true, locked: true, sessionId: 'bound-1' });
      assert.deepStrictEqual(calls, ['new', 'set:model:o1']);
      assert.strictEqual(h.registry.get(virtualSessionAtom)?.draft, 'hello');
      assert.strictEqual(h.registry.get(virtualSessionAtom)?.sessionId, undefined);
    }),
  );

  it.effect('after Connection lost the next usable Binds a fresh session', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      yield* seedVirtual(h);
      yield* Effect.gen(function* () {
        yield* fakeSessionNew('old', h.fold);
        h.fold.onPhase('usable');
        yield* h.drain;
        assert.strictEqual(h.registry.get(virtualSessionAtom)?.sessionId, 'old');
      }).pipe(Effect.scoped);
      // Let the detached Bind fiber settle its bookkeeping (the harness's retry sleep does this in the app).
      yield* Effect.yieldNow;

      yield* fakeSessionNew('new', h.fold);
      h.fold.onPhase('usable');
      yield* h.drain;

      assert.strictEqual(h.registry.get(virtualSessionAtom)?.sessionId, 'new');
      assert.notProperty(h.snapshot().sessions, 'old');
    }),
  );

  it.effect('a Bind in flight at Connection lost does not bind the dead session', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      const calls: string[] = [];
      yield* installFakeAgent(calls, {
        duringNew: Effect.sync(() => {
          h.fold.onConnectionLost();
        }),
      });
      yield* seedVirtual(h);
      h.fold.onPhase('usable');
      yield* h.drain;

      assert.isUndefined(h.registry.get(virtualSessionAtom)?.sessionId);
      assert.notProperty(h.snapshot().sessions, 'bound-1');
    }),
  );
});

describe('Harness event fold: Session History', () => {
  it.effect('a live session_info_update updates a tracked row and never creates a row for an untracked id', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      updateHarnessSnapshot(h.registry, LT, current => ({
        ...current,
        sessionHistory: [{ cwd: '/a', sessionId: 'tracked', title: 'old' }],
      }));
      h.fold.onSessionUpdate('tracked', { sessionUpdate: 'session_info_update', title: 'new' });
      h.fold.onSessionUpdate('untracked', { sessionUpdate: 'session_info_update', title: 'stranger' });
      yield* h.drain;

      assert.deepStrictEqual(
        h.snapshot().sessionHistory.map(entry => [entry.sessionId, entry.title]),
        [['tracked', 'new']],
      );
    }).pipe(Effect.scoped),
  );
});

const modelOption = (currentValue: string) => ({
  choices: [
    { id: 'gpt', name: 'GPT' },
    { id: 'o1', name: 'o1' },
  ],
  currentValue,
  id: 'model',
  name: 'Model',
  type: 'select' as const,
});

describe('Harness event fold: Config option index', () => {
  it.effect('a publish sets the index, resets unsupported Virtual values, and writes the cache', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      yield* seedVirtual(h, 'retired');
      const index: ConfigOptionIndex = {
        byModel: { gpt: [modelOption('gpt')] },
        defaultModelId: 'gpt',
        unavailableModelIds: [],
      };

      h.fold.onConfigOptionIndexPublish(index);
      yield* h.drain;

      assert.strictEqual(h.registry.get(configOptionIndexAtom(LT)), index);
      assert.isTrue(h.fold.hasConfigOptionIndex());
      assert.deepStrictEqual(h.registry.get(virtualSessionAtom)?.configValues, { model: 'gpt' });
      const cached = yield* readConfigOptionIndexCache(toLaunchTarget(LT)).pipe(Effect.provide(h.layer));
      assert.deepStrictEqual(Option.getOrUndefined(cached), index);
    }),
  );

  it.effect('Lazy hydrate merges a picked model row into the published index', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      assert.isFalse(h.fold.hasConfigOptionIndex());
      h.fold.onConfigOptionIndexPublish({
        byModel: { gpt: [modelOption('gpt')] },
        defaultModelId: 'gpt',
        unavailableModelIds: ['o1'],
      });

      h.fold.onConfigIndexEvent({
        _tag: 'ModelPicked',
        modelId: 'o1',
        response: {
          configOptions: [
            {
              currentValue: 'o1',
              id: 'model',
              name: 'Model',
              options: [
                { name: 'GPT', value: 'gpt' },
                { name: 'o1', value: 'o1' },
              ],
              type: 'select',
            },
          ],
        },
      });
      yield* h.drain;

      const merged = h.registry.get(configOptionIndexAtom(LT));
      assert.deepStrictEqual(Object.keys(merged?.byModel ?? {}).sort(), ['gpt', 'o1']);
      assert.deepStrictEqual(merged?.unavailableModelIds, []);
      const cached = yield* readConfigOptionIndexCache(toLaunchTarget(LT)).pipe(Effect.provide(h.layer));
      assert.deepStrictEqual(Object.keys(Option.getOrUndefined(cached)?.byModel ?? {}).sort(), ['gpt', 'o1']);
    }),
  );

  it.effect('newly advertised models are written to the top of Model order', () =>
    Effect.gen(function* () {
      const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), r =>
        Effect.sync(() => {
          r.dispose();
        }),
      );
      const written: unknown[] = [];
      const fold = makeHarnessEventFold({
        launchTarget: LT,
        registry,
        runFork: () => undefined,
        setModelPickerPrefs: prefs => {
          written.push(prefs);
        },
      });
      const select = (ids: readonly string[]) => ({
        configOptions: [
          {
            currentValue: 'gpt',
            id: 'model',
            name: 'Model',
            options: ids.map(id => ({ name: id, value: id })),
            type: 'select',
          },
        ],
      });
      fold.onConfigIndexEvent({ _tag: 'SessionNew', response: select(['gpt']) });
      assert.deepStrictEqual(written, []);
      fold.onConfigIndexEvent({ _tag: 'ModelPicked', modelId: 'gpt', response: select(['gpt', 'fresh']) });
      assert.deepStrictEqual(written, [{ hidden: [], order: ['fresh'] }]);
    }),
  );
});
