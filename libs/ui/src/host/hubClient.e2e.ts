import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pid as hubPid } from 'node:process';
import { pathToFileURL } from 'node:url';

import {
  mcpCallTool,
  mcpInitialize,
  runHubProcess,
  startHub as startHubServer,
  testHubDatabase,
} from '@apps/hub/testing';
/**
 * End to end across the real pieces: a real hub on a free port, the real hub client (health probe, discovery file,
 * WebSocket), a fake agent, and raw MCP-over-HTTP standing in for the agent's tool call. `it.live`: real sockets and
 * timers, which the TestClock would stall.
 */
import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { OS, WindowId } from '@lib/context-services';
import { renderHandoffDocument } from '@lib/orchestration/harness/handoffDocument';
import { backendHarnessSnapshotAtom } from '@lib/orchestration/harness/harnessSnapshot';
import { createSession } from '@lib/orchestration/harness/sessionRpc';
import { databaseIdentity, PROTOCOL_VERSION } from '@lib/orchestration/protocol';
import type { SessionKey } from '@lib/orchestration/protocol';
import { ACP_PARENT_SESSION_ID, ACP_SESSION_ID } from '@lib/orchestration/telemetryKeys';
import { Deferred, Effect, Exit, Fiber, Layer, Option, Schedule, Scope, Stream, Tracer } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import type { Atom } from 'effect/reactivity';
import { TestClock } from 'effect/testing';
import { vi } from 'vitest';

import {
  enabledLaunchTargetsAtom,
  providerBootstrapDoneAtom,
  selectedSessionAtom,
  selectedSessionLaunchTargetAtom,
} from '../atoms/backendState.atoms.ts';
import { createChatAtoms } from '../atoms/chat.atoms.ts';
import { composerAtom, createComposerAtoms } from '../atoms/composer.atoms.ts';
import { bearerOf, installFakeAgent } from '../atoms/fakeAgent.testing.ts';
import type { McpReceived } from '../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../atoms/mockHostLayer.testing.ts';
import { createUserSettingsAtoms } from '../atoms/userSettings/userSettings.atoms.ts';
import {
  ensureVirtual,
  sendVirtual,
  setVirtualLaunchTarget,
  unknownFirstSendAtom,
  updateVirtualDraft,
  virtualSessionAtom,
} from '../atoms/virtualSession.atoms.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { expectHandoff } from './handoffSubmission.ts';
import { HubUnavailable, runHubClient } from './hubClient.ts';
import { onHubAvailability, setHubAvailability } from './hubConnection.ts';
import type { HubAvailability } from './hubConnection.ts';
import { hubControlAtom, hubFeedsAtom } from './hubControl.ts';
import { forgetAllMcpTokens } from './hubSessions.ts';
import { HUB_TOOL_HANDLERS } from './hubTools.ts';
import { clearHubWire, hubWireEntries } from './hubWireLog.ts';

const handoffFields = { currentState: 'state', nextSteps: 'next' };

/**
 * A port nothing listens on right now. Only for a hub the client under test starts itself: the client needs the number
 * before the hub exists, so the gap between release and bind cannot be closed. A hub the test starts first binds port 0
 * instead (`startHubOnEphemeralPort`) and hands its bound port to the client.
 */
const freePort = Effect.promise(
  () =>
    new Promise<number>(resolve => {
      const server = createServer();
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        server.close(() => {
          resolve(port);
        });
      });
    }),
);

/** A temp OS home; the hub writes `<home>/.hoa/hub.json` and the client reads it from there. */
const homeLayer = (home: string) =>
  Layer.mergeAll(
    mockHostLayer,
    NodeFileSystem.layer,
    NodePath.layer,
    Layer.succeed(OS, {
      arch: () => 'arm64',
      cwd: () => home,
      env: () => ({}),
      homedir: () => home,
      platform: () => platform(),
    }),
  );

const TEST_DATABASE_FILE = 'hoa.sqlite';

/** Run a hub process (discovery file included) in its own scope; close the scope to stop it. */
const startHubIn = (home: string, port: number) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const hub = yield* runHubProcess({
      databaseFile: TEST_DATABASE_FILE,
      home: join(home, '.hoa'),
      idleGrace: '10 seconds',
      legacyToolForwarding: true,
      port,
    }).pipe(Scope.provide(scope));
    yield* hub.awaitStartup;
    return scope;
  });

/** Like {@link startHubIn} but the hub binds an OS-assigned port, returned with the scope: no reserve-then-release race. */
const startHubOnEphemeralPort = (home: string) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const hub = yield* runHubProcess({
      databaseFile: TEST_DATABASE_FILE,
      home: join(home, '.hoa'),
      idleGrace: '10 seconds',
      legacyToolForwarding: true,
      port: 0,
    }).pipe(Scope.provide(scope));
    yield* hub.awaitStartup;
    return { port: hub.port, scope };
  });

const waitFor = (predicate: (availability: HubAvailability) => boolean) =>
  Effect.callback<HubAvailability>(resume => {
    const unsubscribe = onHubAvailability(next => {
      if (predicate(next)) {
        resume(Effect.succeed(next));
      }
    });
    return Effect.sync(unsubscribe);
  }).pipe(Effect.timeout('8 seconds'));

const isAvailable = (availability: HubAvailability) => availability._tag === 'available';

/** Create a Codex session through the real RPC; the agent's view of its hub credential. */
const sessionWithCredential = (parentSessionId?: string) =>
  Effect.gen(function* () {
    const received: McpReceived[] = [];
    yield* installFakeAgent([], { mcp: { received } });
    const { result } = yield* createSession('codex-acp', '/w', { parentSessionId });
    const [server] = received[0].servers as readonly { url: string }[];
    return { sessionId: result.sessionId, token: bearerOf(received[0].servers), url: server.url };
  });

/** The agent calls `submit_handoff` over MCP while a Handoff waits; resolves to the document the Harness received. */
const agentSubmitsHandoff = (url: string, token: string, sessionId: string, document: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const waiting = yield* expectHandoff('codex-acp', sessionId);
      const { sessionId: mcpSession } = yield* mcpInitialize(url, token);
      const result = yield* mcpCallTool(url, token, mcpSession, 'submit_handoff', { ...handoffFields, goal: document });
      assert.isFalse(result.isError ?? false);
      return yield* Deferred.await(waiting);
    }),
  );

const reset = Effect.sync(() => {
  forgetAllMcpTokens();
  setHubAvailability({ _tag: 'unavailable', reason: 'No hub in this test.' });
});

const registry = AtomRegistry.make();

describe('hub client + hub', () => {
  it.live('reopens an accepted First Send after attachment expiry from a surviving Virtual webview', () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
    const hoa = join(home, '.hoa');
    mkdirSync(hoa);
    writeFileSync(join(hoa, 'settings.json'), JSON.stringify({ providerEnabled: { 'mock-acp': true } }));
    return Effect.gen(function* () {
      vi.stubEnv('HOA_MOCK_ACP', 'true');
      vi.stubEnv('HOA_MOCK_ACP_ENTRY', join(import.meta.dirname, '../../../mock-acp-agent/src/main.ts'));
      vi.stubEnv('HOA_MOCK_ACP_SCENARIO', 'load-history');
      vi.stubEnv('HOA_MOCK_ACP_SESSION_COUNT', '8');
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          vi.unstubAllEnvs();
        }),
      );
      yield* Effect.addFinalizer(() => reset);
      const db = testHubDatabase(hoa, TEST_DATABASE_FILE);
      const hub = yield* startHubServer({
        ...db,
        home: hoa,
        idleGrace: '15 seconds',
        port: 0,
        profile: 'dev',
        secret: 'first-send-test',
        sync: { attachmentGrace: '1 second' },
      });
      yield* hub.awaitStartup;
      writeFileSync(
        join(hoa, 'hub.json'),
        JSON.stringify({
          databaseIdentity: db.databaseIdentity,
          pid: hubPid,
          port: hub.port,
          protocolVersion: PROTOCOL_VERSION,
          secret: 'first-send-test',
        }),
      );
      const window = AtomRegistry.make();
      window.set(providerBootstrapDoneAtom, true);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          window.dispose();
        }),
      );
      const connect = runHubClient({
        clientKind: 'test',
        port: hub.port,
        registry: window,
        startHub: Effect.fail(new HubUnavailable({ reason: 'must not start' })),
        syncSettings: true,
        syncSessions: true,
      }).pipe(Effect.provideService(WindowId, 'surviving-first-send'));
      const wait = <A>(source: AtomRegistry.AtomRegistry, atom: Atom.Atom<A>, predicate: (value: A) => boolean) =>
        AtomRegistry.toStream(source, atom).pipe(
          Stream.filter(predicate),
          Stream.runHead,
          Effect.timeout('10 seconds'),
        );
      const harness = hub.harness!;
      yield* harness.startProvider('mock-acp');
      const started = Deferred.makeUnsafe<SessionKey>();
      const resume = Deferred.makeUnsafe<undefined>();
      const { configureNewSession, sendDraft } = harness;
      let sends = 0;
      Object.assign(harness, {
        configureNewSession: ((ref, config, stillCurrent) =>
          Deferred.succeed(started, ref).pipe(
            Effect.andThen(Deferred.await(resume)),
            Effect.andThen(configureNewSession(ref, config, stillCurrent)),
          )) satisfies typeof configureNewSession,
        sendDraft: ((...args) =>
          Effect.suspend(() => {
            sends += 1;
            return sendDraft(...args);
          })) satisfies typeof sendDraft,
      });

      const first = yield* Effect.forkScoped(connect);
      yield* wait(window, enabledLaunchTargetsAtom, targets => targets.includes('mock-acp'));
      yield* wait(window, hubFeedsAtom, feeds => {
        const state = feeds.get('summary')?.state;
        return state !== undefined && 'providers' in state && state.providers['mock-acp'].phase === 'ready';
      });
      yield* ensureVirtual(window, { cwd: home });
      yield* setVirtualLaunchTarget(window, 'mock-acp');
      updateVirtualDraft(window, window.get(virtualSessionAtom)?.id, () => ({ draft: 'One attempt' }));
      const send = yield* sendVirtual(window, () => Effect.die('Unexpected local prompt')).pipe(Effect.forkScoped);
      const ref = yield* Deferred.await(started).pipe(Effect.timeout('10 seconds'));
      yield* Fiber.interrupt(first);
      yield* wait(window, unknownFirstSendAtom, attempt => attempt !== undefined);
      yield* Deferred.succeed(resume, undefined);
      yield* wait(
        harness.registry,
        backendHarnessSnapshotAtom('mock-acp'),
        snapshot => snapshot.released?.has(ref.sessionId) === true,
      );
      yield* Effect.forkScoped(connect);
      yield* Fiber.join(send).pipe(Effect.timeout('10 seconds'));
      yield* wait(
        window,
        selectedSessionAtom,
        session => session?.sessionId === ref.sessionId && session.status === 'active',
      );
      assert.isUndefined(window.get(unknownFirstSendAtom));
      assert.strictEqual(sends, 1);
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)));
  });

  it.live('shared settings actions synchronize preferences and restore defaults through the socket', () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
    mkdirSync(join(home, '.hoa'));
    const settingsFile = join(home, '.hoa', 'settings.json');
    writeFileSync(
      settingsFile,
      JSON.stringify({
        providerEnabled: { 'claude-agent-acp': false, 'codex-acp': false, 'antigravity-acp': false },
        chatWidth: 'wide',
      }),
    );
    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const { port, scope: hub } = yield* startHubOnEphemeralPort(home);
      yield* Effect.addFinalizer(() => Scope.close(hub, Exit.void));
      const first = AtomRegistry.make();
      const second = AtomRegistry.make();
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          first.dispose();
          second.dispose();
        }),
      );
      const settings = createUserSettingsAtoms(createHostRuntime(mockHostLayer).atomRuntime, 'hub');
      const startHub = Effect.fail(new HubUnavailable({ reason: 'must not start' }));
      for (const [id, windowRegistry] of [
        ['first', first],
        ['second', second],
      ] as const) {
        const unmount = windowRegistry.mount(settings.userSettingsAtom);
        yield* Effect.addFinalizer(() => Effect.sync(unmount));
        yield* Effect.forkScoped(
          runHubClient({
            clientKind: 'test',
            port,
            registry: windowRegistry,
            startHub,
            syncSettings: true,
            syncSessions: true,
          }).pipe(Effect.provideService(WindowId, id)),
        );
      }

      const waitWidth = (windowRegistry: AtomRegistry.AtomRegistry, width: 'comfortable' | 'wide' | 'full') =>
        AtomRegistry.toStream(windowRegistry, settings.chatWidthAtom).pipe(
          Stream.filter(value => value === width),
          Stream.runHead,
          Effect.timeout('3 seconds'),
        );
      yield* waitWidth(first, 'wide');
      yield* waitWidth(second, 'wide');
      first.set(settings.chatWidthAtom, 'full');
      yield* waitWidth(second, 'full');
      second.set(settings.persistUserSettingsAtomFn, 'resetPreferences');
      yield* waitWidth(first, 'comfortable');
      const summary = first.get(hubFeedsAtom).get('summary');
      assert.isFalse(summary?.recovering);
      assert.isDefined(summary?.state);
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)));
  });

  it.live('first Send, shared draft selectors, and a peer permission reply use the live Hub', () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
    mkdirSync(join(home, '.hoa'));
    writeFileSync(
      join(home, '.hoa', 'settings.json'),
      JSON.stringify({
        providerEnabled: {
          'claude-agent-acp': false,
          'codex-acp': false,
          'antigravity-acp': false,
          'cursor-acp': false,
          'mock-acp': true,
        },
      }),
    );
    return Effect.gen(function* () {
      vi.stubEnv('HOA_MOCK_ACP', 'true');
      vi.stubEnv('HOA_MOCK_ACP_ENTRY', join(import.meta.dirname, '../../../mock-acp-agent/src/main.ts'));
      vi.stubEnv('HOA_MOCK_ACP_SCENARIO', 'permission');
      vi.stubEnv('HOA_MOCK_ACP_PARAMS', 'images=true');
      vi.stubEnv('HOA_MOCK_ACP_SESSION_COUNT', '8');
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          vi.unstubAllEnvs();
        }),
      );
      yield* Effect.addFinalizer(() => reset);
      const { port, scope: hub } = yield* startHubOnEphemeralPort(home);
      yield* Effect.addFinalizer(() => Scope.close(hub, Exit.void));

      const first = AtomRegistry.make();
      const second = AtomRegistry.make();
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          first.dispose();
          second.dispose();
        }),
      );
      const runtime = createHostRuntime(Layer.mergeAll(mockHostLayer, NodeFileSystem.layer, NodePath.layer));
      const imagePath = join(home, 'attachment #1.png');
      writeFileSync(imagePath, Uint8Array.of(97));
      const composer = createComposerAtoms(runtime);
      const chat = createChatAtoms(runtime);
      const startHub = Effect.fail(new HubUnavailable({ reason: 'must not start' }));
      for (const [id, windowRegistry] of [
        ['sender', first],
        ['peer', second],
      ] as const) {
        windowRegistry.set(providerBootstrapDoneAtom, true);
        yield* Effect.forkScoped(
          runHubClient({
            clientKind: 'test',
            port,
            registry: windowRegistry,
            startHub,
            syncSettings: true,
            syncSessions: true,
          }).pipe(Effect.provideService(WindowId, id)),
        );
      }

      const wait = <A>(
        windowRegistry: AtomRegistry.AtomRegistry,
        atom: Atom.Atom<A>,
        predicate: (value: A) => boolean,
      ) =>
        AtomRegistry.toStream(windowRegistry, atom).pipe(
          Stream.filter(predicate),
          Stream.runHead,
          Effect.timeout('10 seconds'),
        );
      for (const windowRegistry of [first, second]) {
        yield* wait(windowRegistry, hubFeedsAtom, feeds => {
          const state = feeds.get('summary')?.state;
          return state !== undefined && 'providers' in state && state.providers['mock-acp'].phase === 'ready';
        });
      }

      yield* ensureVirtual(first, { cwd: home }).pipe(Effect.provide(mockHostLayer));
      yield* setVirtualLaunchTarget(first, 'mock-acp').pipe(Effect.provide(mockHostLayer));
      first.set(composer.editComposerAtomFn, { draft: 'first prompt' });
      yield* AtomRegistry.getResult(first, composer.editComposerAtomFn, { suspendOnWaiting: true });
      first.set(composer.attachComposerImagesAtomFn, { _tag: 'Paths', paths: [imagePath] });
      yield* AtomRegistry.getResult(first, composer.attachComposerImagesAtomFn, { suspendOnWaiting: true });
      first.set(composer.submitComposerAtomFn, undefined);
      yield* AtomRegistry.getResult(first, composer.submitComposerAtomFn, { suspendOnWaiting: true });
      const running = yield* wait(first, selectedSessionAtom, session => session?.pendingPermission !== undefined);
      assert.strictEqual(running._tag, 'Some');
      const sentImage = Option.getOrUndefined(running)?.transcript.items.find(item => item.kind === 'user_message');
      assert.strictEqual(
        sentImage?.kind === 'user_message' ? sentImage.images?.[0]?.uri : undefined,
        pathToFileURL(imagePath).href,
      );
      const sessionId = Option.getOrUndefined(running)?.sessionId;
      assert.isDefined(sessionId);
      assert.strictEqual(first.get(selectedSessionLaunchTargetAtom), 'mock-acp');
      const ref = { launchTarget: 'mock-acp', sessionId } as const;
      const joined = yield* second.get(hubControlAtom)!.command({ op: 'activate', input: ref });
      assert.strictEqual(joined?.status, 'ok');

      const peer = yield* wait(second, selectedSessionAtom, session => session?.pendingPermission !== undefined);
      assert.strictEqual(peer._tag, 'Some');
      const displayed = Option.getOrUndefined(peer)?.pendingPermission;
      assert.isDefined(displayed);
      const optionId = displayed.request.options[0]?.optionId;
      assert.isDefined(optionId);
      second.set(chat.respondPermissionAtomFn, { ...ref, displayed, optionId });
      yield* AtomRegistry.getResult(second, chat.respondPermissionAtomFn, { suspendOnWaiting: true });
      yield* wait(
        first,
        selectedSessionAtom,
        session => session?.status === 'active' && session.pendingPermission === undefined,
      );
      first.set(composer.editComposerAtomFn, { draft: 'shared next prompt' });
      yield* wait(second, composerAtom, view => view.draft === 'shared next prompt');
      const stop = second.mount(composer.hydrateSharedComposerAtom);
      yield* Effect.addFinalizer(() => Effect.sync(stop));
      first.set(composer.attachComposerImagesAtomFn, { _tag: 'Paths', paths: [imagePath] });
      yield* AtomRegistry.getResult(first, composer.attachComposerImagesAtomFn, { suspendOnWaiting: true });
      yield* wait(second, composerAtom, view => view.attachments[0]?.previewDataUrl === 'data:image/png;base64,YQ==');
      assert.strictEqual(second.get(composerAtom).attachments[0]?.uri, pathToFileURL(imagePath).href);
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)));
  });

  it.effect('a dev client refuses the production hub on its port, naming the setting to change', () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const { port, scope: hub } = yield* startHubOnEphemeralPort(home);
      yield* Effect.addFinalizer(() => Scope.close(hub, Exit.void));
      yield* Effect.forkScoped(
        runHubClient({
          buildTarget: 'dev',
          clientKind: 'test',
          port,
          registry,
          startHub: Effect.fail(new HubUnavailable({ reason: 'must not start' })),
        }),
      );
      const result = yield* waitFor(value => value._tag === 'unavailable');
      assert.include(result._tag === 'unavailable' ? result.reason : '', '"devHubPort" in ~/.hoa-dev/settings.json');
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)), TestClock.withLive);
  });

  it.live('starts a hub when none answers, then routes an agent tool call to the owning session', () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const port = yield* freePort;
      let hub: Scope.Closeable | undefined;
      yield* Effect.addFinalizer(() => (hub === undefined ? Effect.void : Scope.close(hub, Exit.void)));
      // Stands in for the launcher: starts a hub process (bind + discovery file) when the client finds none.
      const startHub = Effect.gen(function* () {
        hub = yield* startHubIn(home, port);
      }).pipe(Effect.mapError(() => new HubUnavailable({ reason: 'start failed' })));

      yield* Effect.forkScoped(runHubClient({ clientKind: 'test', port, registry, startHub }));
      yield* waitFor(isAvailable);

      const { sessionId, token, url } = yield* sessionWithCredential();
      assert.strictEqual(url, `http://127.0.0.1:${port}/mcp`);
      assert.strictEqual(
        yield* agentSubmitsHandoff(url, token, sessionId, 'end to end plan'),
        renderHandoffDocument({ currentState: 'state', goal: 'end to end plan', nextSteps: 'next' }),
      );
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)));
  });

  it.live(
    'forwards structured failures end to end: a handoff nobody asked for, and an unknown subagent to wait on or cancel',
    () => {
      const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
      return Effect.gen(function* () {
        yield* Effect.addFinalizer(() => reset);
        const port = yield* freePort;
        let hub: Scope.Closeable | undefined;
        yield* Effect.addFinalizer(() => (hub === undefined ? Effect.void : Scope.close(hub, Exit.void)));
        const startHub = Effect.gen(function* () {
          hub = yield* startHubIn(home, port);
        }).pipe(Effect.mapError(() => new HubUnavailable({ reason: 'start failed' })));
        yield* Effect.forkScoped(runHubClient({ clientKind: 'test', port, registry, startHub }));
        yield* waitFor(isAvailable);

        const { token, url } = yield* sessionWithCredential();
        const { sessionId: mcpSession } = yield* mcpInitialize(url, token);
        const call = (tool: string, args: Record<string, unknown>) => mcpCallTool(url, token, mcpSession, tool, args);

        const handoff = yield* call('submit_handoff', { ...handoffFields, goal: 'nobody asked' });
        assert.isTrue(handoff.isError);
        assert.deepInclude(handoff.structuredContent ?? JSON.parse((handoff.content as { text: string }[])[0].text), {
          reason: 'not_requested',
        });

        const waited = yield* call('wait_subagent', { ids: ['nope'] });
        assert.isTrue(waited.isError);
        assert.deepInclude(JSON.parse((waited.content as { text: string }[])[0].text), {
          reason: 'unknown_subagent',
          unknownIds: ['nope'],
        });

        const cancelled = yield* call('cancel_subagent', { subagentId: 'nope' });
        assert.isTrue(cancelled.isError);
        assert.deepInclude(JSON.parse((cancelled.content as { text: string }[])[0].text), {
          reason: 'unknown_subagent',
          unknownIds: ['nope'],
        });
      }).pipe(Effect.scoped, Effect.provide(homeLayer(home)));
    },
  );

  it.live('a handler defect still answers the agent, as an internal error, instead of hanging the call', () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const port = yield* freePort;
      let hub: Scope.Closeable | undefined;
      yield* Effect.addFinalizer(() => (hub === undefined ? Effect.void : Scope.close(hub, Exit.void)));
      const startHub = Effect.gen(function* () {
        hub = yield* startHubIn(home, port);
      }).pipe(Effect.mapError(() => new HubUnavailable({ reason: 'start failed' })));
      yield* Effect.forkScoped(runHubClient({ clientKind: 'test', port, registry, startHub }));
      yield* waitFor(isAvailable);

      const spy = vi.spyOn(HUB_TOOL_HANDLERS, 'list_subagent_targets').mockImplementation(() => Effect.die('boom'));
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          spy.mockRestore();
        }),
      );
      const { token, url } = yield* sessionWithCredential();
      const { sessionId } = yield* mcpInitialize(url, token);
      const result = yield* mcpCallTool(url, token, sessionId, 'list_subagent_targets', {}).pipe(
        Effect.timeout('5 seconds'),
      );
      assert.isTrue(result.isError);
      assert.notInclude(JSON.stringify(result), 'boom');
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)));
  });

  it.live('starts and connects to a development hub using its own discovery file', () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-dev-'));
    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const port = yield* freePort;
      let hub: Scope.Closeable | undefined;
      yield* Effect.addFinalizer(() => (hub === undefined ? Effect.void : Scope.close(hub, Exit.void)));
      const startHub = Effect.gen(function* () {
        hub = yield* Scope.make();
        const running = yield* runHubProcess({
          buildTarget: 'dev',
          databaseFile: TEST_DATABASE_FILE,
          home: join(home, '.hoa-dev'),
          idleGrace: '10 seconds',
          legacyToolForwarding: true,
          port,
        }).pipe(Scope.provide(hub));
        yield* running.awaitStartup;
      }).pipe(Effect.mapError(() => new HubUnavailable({ reason: 'start failed' })));
      yield* Effect.forkScoped(
        runHubClient({
          buildTarget: 'dev',
          clientKind: 'test',
          port,
          registry,
          startHub,
        }),
      );
      yield* waitFor(isAvailable);
      const { sessionId, token, url } = yield* sessionWithCredential();
      assert.strictEqual(
        yield* agentSubmitsHandoff(url, token, sessionId, 'development plan'),
        renderHandoffDocument({ currentState: 'state', goal: 'development plan', nextSteps: 'next' }),
      );
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)));
  });

  it.live('the Harness handles a routed tool call as a child of the hub.toolCall span: one trace', () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
    // Hub and Harness run in this process, so one tracer sees both sides.
    const spans: Tracer.NativeSpan[] = [];
    const tracerLive = Layer.succeed(
      Tracer.Tracer,
      Tracer.make({
        span: options => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      }),
    );
    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const { port, scope: hub } = yield* startHubOnEphemeralPort(home);
      yield* Effect.addFinalizer(() => Scope.close(hub, Exit.void));
      const startHub = Effect.fail(new HubUnavailable({ reason: 'already running' }));
      yield* Effect.forkScoped(runHubClient({ clientKind: 'test', port, registry, startHub }));
      yield* waitFor(isAvailable);
      const { sessionId, token, url } = yield* sessionWithCredential();
      yield* agentSubmitsHandoff(url, token, sessionId, 'traced');

      const hubCall = spans.find(span => span.name === 'hub.toolCall');
      const handled = spans.find(span => span.name === 'hub.handleToolCall');
      assert.isDefined(hubCall);
      assert.isDefined(handled);
      assert.strictEqual(handled?.traceId, hubCall?.traceId);
      assert.strictEqual(Option.getOrUndefined(handled?.parent ?? Option.none())?.spanId, hubCall?.spanId);
      assert.strictEqual(handled?.attributes.get('hub.tool'), 'submit_handoff');
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)), Effect.provide(tracerLive));
  });

  it.live('survives a hub restart: existing credentials are re-registered and route again', () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
    // The hub runs in this process, so its spans land here: a Spawned subagent session's parent must survive the restart.
    const hubSpans: Tracer.NativeSpan[] = [];
    const tracerLive = Layer.succeed(
      Tracer.Tracer,
      Tracer.make({
        span: options => {
          const span = new Tracer.NativeSpan(options);
          hubSpans.push(span);
          return span;
        },
      }),
    );
    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const { port, scope: first } = yield* startHubOnEphemeralPort(home);
      let hub = first;
      yield* Effect.addFinalizer(() => Scope.close(hub, Exit.void));
      const startHub = Effect.gen(function* () {
        hub = yield* startHubIn(home, port);
      }).pipe(Effect.mapError(() => new HubUnavailable({ reason: 'start failed' })));

      yield* Effect.forkScoped(runHubClient({ clientKind: 'test', port, registry, startHub }));
      yield* waitFor(isAvailable);
      const { sessionId, token, url } = yield* sessionWithCredential('parent-1');

      // The hub dies; the client notices, starts a new one on the same port and re-registers the session's token.
      const seen: HubAvailability['_tag'][] = [];
      yield* Effect.acquireRelease(
        Effect.sync(() => onHubAvailability(next => seen.push(next._tag))),
        unsubscribe => Effect.sync(unsubscribe),
      );
      yield* Scope.close(hub, Exit.void);
      yield* Effect.sleep('50 millis').pipe(
        Effect.repeat({ until: () => seen.includes('connecting') && seen.at(-1) === 'available' }),
        Effect.timeout('8 seconds'),
      );

      assert.strictEqual(
        yield* agentSubmitsHandoff(url, token, sessionId, 'after restart'),
        renderHandoffDocument({ currentState: 'state', goal: 'after restart', nextSteps: 'next' }),
      );
      const restartedCall = hubSpans.filter(span => span.name === 'hub.toolCall').at(-1);
      assert.strictEqual(restartedCall?.attributes.get(ACP_SESSION_ID), sessionId);
      assert.strictEqual(restartedCall?.attributes.get(ACP_PARENT_SESSION_ID), 'parent-1');
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)), Effect.provide(tracerLive));
  });

  it.live('logs a Session sync frame by its kind only', () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const { port, scope: hub } = yield* startHubOnEphemeralPort(home);
      yield* Effect.addFinalizer(() => Scope.close(hub, Exit.void));
      clearHubWire();
      const connect = runHubClient({
        clientKind: 'test',
        port,
        registry,
        startHub: Effect.fail(new HubUnavailable({ reason: 'must not start' })),
      });
      // The Hub remembers the window, so its second connection is sent `windowRestored`.
      const client = connect.pipe(Effect.provideService(WindowId, crypto.randomUUID()));
      const first = yield* Effect.forkScoped(client);
      yield* waitFor(isAvailable);
      yield* Fiber.interrupt(first);
      setHubAvailability({ _tag: 'unavailable', reason: 'between connections' });
      yield* Effect.forkScoped(client);
      const received = () =>
        hubWireEntries()
          .map(entry => entry.message as { readonly type?: string })
          .filter(message => message.type === 'windowRestored');
      yield* Effect.suspend(() => (received().length > 0 ? Effect.void : Effect.fail('not yet' as const))).pipe(
        Effect.retry({ schedule: Schedule.spaced('10 millis'), times: 500 }),
      );
      assert.deepStrictEqual(received(), [{ type: 'windowRestored' }]);
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)));
  });

  it.live("ignores a crashed hub's leftover discovery file and connects to the hub it started", () => {
    const home = mkdtempSync(join(tmpdir(), 'hoa-e2e-'));
    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const port = yield* freePort;
      // What a SIGKILLed hub leaves behind: same fixed port, a dead pid, a secret no live hub accepts.
      mkdirSync(join(home, '.hoa'), { recursive: true });
      writeFileSync(
        join(home, '.hoa', 'hub.json'),
        JSON.stringify({
          databaseIdentity: databaseIdentity(TEST_DATABASE_FILE),
          pid: 999_999,
          port,
          protocolVersion: PROTOCOL_VERSION,
          secret: 'dead',
        }),
      );
      // A detached hub answers /health as soon as it binds, a moment before it publishes its own discovery file.
      const testScope = yield* Effect.scope;
      const startHub = Effect.gen(function* () {
        const running = yield* startHubServer({
          ...testHubDatabase(undefined, TEST_DATABASE_FILE),
          idleGrace: '10 seconds',
          legacyToolForwarding: true,
          port,
          secret: 'live',
        });
        yield* running.awaitStartup;
        yield* Effect.forkIn(
          Effect.andThen(
            Effect.sleep('500 millis'),
            Effect.sync(() => {
              writeFileSync(
                join(home, '.hoa', 'hub.json'),
                JSON.stringify({
                  databaseIdentity: databaseIdentity(TEST_DATABASE_FILE),
                  pid: hubPid,
                  port,
                  protocolVersion: PROTOCOL_VERSION,
                  secret: 'live',
                }),
              );
            }),
          ),
          testScope,
        );
      }).pipe(
        Scope.provide(testScope),
        Effect.mapError(() => new HubUnavailable({ reason: 'start failed' })),
      );
      const seen: HubAvailability['_tag'][] = [];
      yield* Effect.acquireRelease(
        Effect.sync(() => onHubAvailability(next => seen.push(next._tag))),
        unsubscribe => Effect.sync(unsubscribe),
      );

      yield* Effect.forkScoped(runHubClient({ clientKind: 'test', port, registry, startHub }));
      yield* waitFor(isAvailable);
      assert.notInclude(seen, 'unavailable');
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)));
  });

  it.live('degrades with a reason when another program holds the port', () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const squatter = createServer((_request, response) => {
        response.end('not a hub');
      });
      const port = yield* Effect.acquireRelease(
        Effect.promise(
          () =>
            new Promise<number>(resolve => {
              squatter.listen(0, '127.0.0.1', () => {
                resolve((squatter.address() as AddressInfo).port);
              });
            }),
        ),
        () =>
          Effect.promise(
            () =>
              new Promise<void>(resolve => {
                squatter.close(() => {
                  resolve();
                });
              }),
          ),
      );
      const startHub = Effect.fail(new HubUnavailable({ reason: 'must not be started' }));

      yield* Effect.forkScoped(runHubClient({ clientKind: 'test', port, registry, startHub }));
      const degraded = yield* waitFor(availability => availability._tag === 'unavailable');
      assert.include(degraded._tag === 'unavailable' ? degraded.reason : '', `port ${port}`);
    }).pipe(Effect.scoped, Effect.provide(homeLayer(mkdtempSync(join(tmpdir(), 'hoa-e2e-'))))),
  );

  it.live("degrades with the launcher's reason when no hub can be started", () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => reset);
      const port = yield* freePort;
      const startHub = Effect.fail(new HubUnavailable({ reason: 'Node.js was not found on PATH.' }));

      yield* Effect.forkScoped(runHubClient({ clientKind: 'test', port, registry, startHub }));
      const degraded = yield* waitFor(availability => availability._tag === 'unavailable');
      assert.deepStrictEqual(degraded, { _tag: 'unavailable', reason: 'Node.js was not found on PATH.' });
    }).pipe(Effect.scoped, Effect.provide(homeLayer(mkdtempSync(join(tmpdir(), 'hoa-e2e-'))))),
  );
});
