import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { createServer, IncomingMessage } from 'node:http';
import { join } from 'node:path';

/**
 * The machine-local Hub owns Sessions, Provider processes and User settings. Windows use the authenticated
 * `/clients` WebSocket and agents use session-scoped MCP credentials.
 */
import { NodeHttpServer } from '@effect/platform-node';
import {
  AppSessionId,
  ClientKind,
  ClientMessage,
  CommandEnvelope,
  HUB_APP_ID,
  HUB_HOST,
  InvalidStoreRequest,
  LegacyClientMessage,
  MAX_CLIENT_FRAME_BYTES,
  PatchSettingsEnvelope,
  PatchSettingsFrame,
  PROTOCOL_VERSION,
  StoreError,
  StoreInternalError,
  StoreNotReady,
  StoreOps,
} from '@lib/orchestration/protocol';
import type {
  HealthPayload,
  HubProfile,
  StartupCode,
  StoreChange,
  StoreRequestFrame,
} from '@lib/orchestration/protocol';
import { APP_SESSION_ID, HUB_CLIENT_KIND, HUB_STARTUP_CODE, sessionAttributes } from '@lib/orchestration/telemetryKeys';
import type { Duration } from 'effect';
import {
  ByteSize,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  PubSub,
  Redacted,
  Ref,
  Schema,
  Scope,
  Semaphore,
  Tracer,
} from 'effect';
import { McpProtocol, McpServer } from 'effect/ai';
import { HttpMiddleware, HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from 'effect/http';
import { Socket } from 'effect/socket';

import { makeImportOps } from './database/importer.ts';
import type { Database } from './database/startup.ts';
import { StartupFailure } from './database/startupFailure.ts';
import { makeHubHarness } from './harness.ts';
import type { HubHarness, HubHarnessOptions } from './harness.ts';
import { makeLocalMcpSessions } from './mcpSessions.ts';
import { makeHubState, notConnected } from './state.ts';
import type { StoreChangeSink } from './store/hubStore.ts';
import { makeHubStore } from './store/hubStore.ts';
import { DEFAULT_FEED_LIMITS } from './sync/feedSender.ts';
import { makeSessionSync } from './sync/sessionSync.ts';
import type { SessionSync, SessionSyncOptions } from './sync/sessionSync.ts';
import { awaitWritable, makeClientDelivery } from './sync/settingsDelivery.ts';
import { makeToolCallTelemetry, RoutingMark } from './toolCall.ts';
import { forwardingHandlers, HubToolkit } from './tools.ts';

/** The calling session's bearer token, provided per `/mcp` request by the auth middleware. */
class CallerToken extends Context.Service<CallerToken, string>()('@apps/hub/CallerToken') {}

export type HubOptions = {
  /**
   * Opens (or stages, migrates and imports) the database once the port is bound: the bind is the single-instance lock,
   * so only one hub ever runs this for a given port. Its outcome is what `/health` reports as `ready` / `code`.
   */
  readonly database: Effect.Effect<Database, StartupFailure, Scope.Scope>;
  /** The non-secret, path-free name of the database `database` opens; `/health` reports it from the first request. */
  readonly databaseIdentity: string;
  /** Production startup work that must run after the bind and before the database is created. */
  readonly prepareSettings?: Effect.Effect<void>;
  /** Legacy tool routing is available to the in-process compatibility fixtures only. */
  readonly legacyToolForwarding?: boolean;

  readonly home?: string;
  /** Which build this hub serves; `prod` when absent. */
  readonly profile?: HubProfile;
  /** The other profile's HOA home, imported from; absent for an isolated run. */
  readonly peerHome?: string;
  /** Grace once no client is connected (also from start), before `awaitIdle` completes. */
  readonly idleGrace: Duration.Input;
  /** `0` binds an ephemeral port (tests). */
  readonly port: number;
  readonly secret: string;
  /** Session sync timings and limits (tests shorten them). */
  readonly sync?: SessionSyncOptions;
  /** Harness seams beyond its home (tests). */
  readonly harness?: Omit<HubHarnessOptions, 'home'>;
};

export type RunningHub = {
  readonly port: number;
  /**
   * Completes once no client has been connected for `idleGrace`, or an authenticated `POST /shutdown` arrived while the
   * database was not ready (the process then exits).
   */
  readonly awaitIdle: Effect.Effect<void>;
  /** The database once startup succeeded; the failure (a closed code) when it did not. Never completes while starting. */
  readonly awaitStartup: Effect.Effect<Database, StartupFailure>;
  /** The Hub's own Agent Harness; absent without a `home`. */
  readonly harness: HubHarness | undefined;
};

/** What `/health` and `/clients` upgrades report: starting up, serving, or failed with a closed code. */
type HubStatus =
  | { readonly _tag: 'failed'; readonly code: StartupCode }
  | { readonly _tag: 'ready' }
  | { readonly _tag: 'starting' };

/**
 * Cap on an agent's `/mcp` request body. Far above any legitimate message (a handoff document is capped well below it in
 * the tool schema), so only a runaway or hostile sender hits it. A `/clients` frame has its own, larger cap
 * ({@link MAX_CLIENT_FRAME_BYTES}): a Hub store read returns a whole entity kind.
 */
const MAX_MESSAGE_BYTES = 1024 * 1024;

/** Agents' MCP clients negotiate down to one of these (all Streamable HTTP; no legacy HTTP+SSE). */
const MCP_PROTOCOLS = [McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26] as const;

export const startHub = Effect.fnUntraced(function* (
  options: HubOptions,
): Effect.fn.Return<RunningHub, unknown, Scope.Scope> {
  const state = makeHubState();
  const legacyToolForwarding = options.legacyToolForwarding ?? options.prepareSettings === undefined;
  const idle = yield* Deferred.make<undefined>();
  const idleTimer = yield* Ref.make<Option.Option<Fiber.Fiber<unknown>>>(Option.none());
  const status = yield* Ref.make<HubStatus>({ _tag: 'starting' });
  const database = yield* Ref.make<Option.Option<Database>>(Option.none());
  const startup = yield* Deferred.make<Database, StartupFailure>();
  /** One import at a time: overlapping pulls and retries run in order. */
  const importLock = Semaphore.makeUnsafe(1);
  const hubScope = yield* Scope.Scope;
  const profile = options.profile ?? 'prod';
  const importOps = (current: Database, notify: (change: StoreChange) => Effect.Effect<void>) =>
    makeImportOps({
      home: options.home,
      lock: importLock,
      notify,
      peerHome: options.peerHome,
      profile,
      sql: current.sql,
    });
  const shutdownRequested = yield* Deferred.make<undefined>();

  const armIdle = Effect.gen(function* () {
    const fiber = yield* Effect.forkDetach(
      Effect.sleep(options.idleGrace).pipe(Effect.andThen(Deferred.succeed(idle, undefined))),
    );
    yield* Ref.set(idleTimer, Option.some(fiber));
  });
  const disarmIdle = Effect.gen(function* () {
    const timer = yield* Ref.getAndSet(idleTimer, Option.none());
    if (Option.isSome(timer)) {
      yield* Fiber.interrupt(timer.value);
    }
  });
  let boundPort = options.port;
  const localMcp = makeLocalMcpSessions(() => `http://${HUB_HOST}:${boundPort}/mcp`);
  const withSessionStore = <A>(use: (store: ReturnType<typeof makeHubStore>) => Effect.Effect<A, StoreError>) =>
    Effect.gen(function* () {
      const current = yield* Ref.get(database);
      if (Option.isNone(current)) return yield* new StoreNotReady({});
      const { sql, recovery } = current.value;
      const store = makeHubStore(sql, change =>
        state
          .broadcast({ change, type: 'storeChanged' })
          .pipe(Effect.andThen(Option.isSome(recovery) ? recovery.value.markDirty : Effect.void)),
      );
      return yield* use(store);
    }).pipe(Effect.withTracerEnabled(false));
  let routeTurnEnd: SessionSync['turnEndAttention'] | undefined;
  let routePending: SessionSync['pendingAttention'] | undefined;
  let persistAcceptedConfig: SessionSync['persistAcceptedConfig'] | undefined;
  const harness =
    options.home === undefined
      ? undefined
      : yield* makeHubHarness({
          mcp: localMcp.sessions,
          ...options.harness,
          deferSettingsLoad: options.prepareSettings !== undefined,
          home: options.home,
          findProject: projectId =>
            withSessionStore(store => store.listProjects({})).pipe(
              Effect.map(projects => projects.find(project => project.id === projectId)),
              Effect.orElseSucceed(() => undefined),
            ),
          onPromptAccepted: (ref, config) => persistAcceptedConfig?.(ref, config) ?? Effect.void,
          onTurnEnd: (ref, stopReason) => routeTurnEnd?.(ref, stopReason),
          onPending: (ref, kind) => routePending?.(ref, kind),
        });
  const sync =
    harness === undefined
      ? undefined
      : yield* makeSessionSync(harness, options.sync ?? {}, withSessionStore, localMcp.hasSession);

  persistAcceptedConfig = sync?.persistAcceptedConfig;
  routePending = sync?.pendingAttention;
  routeTurnEnd = sync?.turnEndAttention;

  // A shutdown request (or any early exit) must not leave the detached grace timer holding the process open.
  yield* Effect.addFinalizer(() => disarmIdle);

  const ToolHandlers = HubToolkit.toLayer(
    forwardingHandlers((tool, args) =>
      // The handler runs on the request's fiber, so the auth middleware's service is still in the fiber context
      // even though `McpServer` strips request services from the context captured at registration.
      Effect.withFiber(fiber => {
        const token = Context.getOrUndefined(fiber.context, CallerToken);
        Context.getOrUndefined(fiber.context, RoutingMark)?.mark();
        if (token === undefined) return Effect.succeed(notConnected('Missing session credential.'));
        if (!localMcp.has(token) && legacyToolForwarding) return state.route(token, tool, args);
        const caller = localMcp.caller(token);
        return caller === undefined || sync === undefined
          ? Effect.succeed(notConnected('The Session credential is not bound.'))
          : sync.toolCall(caller, tool, args);
      }),
    ),
  );

  // Bearer auth for `/mcp`: the token must be registered; provides it to the tool handlers.
  const BearerAuth = HttpRouter.middleware<{ provides: CallerToken }>()(httpEffect =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const header = request.headers.authorization;
      const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
      if (token === undefined || !(localMcp.has(token) || (legacyToolForwarding && state.isRegistered(token)))) {
        return HttpServerResponse.text('Unauthorized', { status: 401 });
      }
      return yield* Effect.provideService(httpEffect, CallerToken, token);
    }),
  );

  const decodeStoreEnvelope = Schema.decodeUnknownOption(
    Schema.Struct({ requestId: Schema.optionalKey(Schema.String), type: Schema.Literal('store') }),
  );

  const respondStoreError = (send: (message: object) => Effect.Effect<void>, requestId: string, error: StoreError) =>
    Schema.encodeEffect(StoreError)(error).pipe(
      Effect.flatMap(encoded => send({ error: encoded, ok: false, requestId, type: 'storeResponse' })),
      Effect.orDie,
    );

  /**
   * One typed response per request: the value, or a typed error (also for input that does not decode). The change
   * notifications for what the request committed go out after its response, so the writer applies its own
   * acknowledgement before it sees the notification about it.
   */
  const handleStoreRequest = (send: (message: object) => Effect.Effect<void>, frame: StoreRequestFrame) =>
    Effect.gen(function* () {
      const current = yield* Ref.get(database);
      if (Option.isNone(current)) {
        return yield* respondStoreError(send, frame.requestId, new StoreNotReady({}));
      }
      const committed: StoreChange[] = [];
      const notify: StoreChangeSink = (change, restamp) =>
        Effect.sync(() => {
          if (restamp !== undefined) sync?.restampWorkspace(restamp);
          committed.push(change);
        });
      const store = makeHubStore(
        current.value.sql,
        notify,
        Option.match(current.value.recovery, { onNone: () => Effect.succeed(false), onSome: r => r.failing }),
        importOps(current.value, notify),
      );
      const publish = Effect.suspend(() =>
        committed.length === 0
          ? Effect.void
          : Effect.forEach(committed, change => state.broadcast({ change, type: 'storeChanged' }), {
              discard: true,
            }).pipe(
              Effect.andThen(
                committed.some(change => change.kind === 'projects')
                  ? (sync?.refreshArchivedProjects ?? Effect.void)
                  : Effect.void,
              ),
              Effect.andThen(
                committed.some(change => change.kind === 'sessions')
                  ? (sync?.refreshHistory() ?? Effect.void)
                  : Effect.void,
              ),
              Effect.andThen(
                Option.match(current.value.recovery, {
                  onNone: () => Effect.void,
                  onSome: recovery => recovery.markDirty,
                }),
              ),
            ),
      );
      const spec = StoreOps[frame.op];
      const input = yield* Schema.decodeUnknownEffect(spec.input)(frame.input).pipe(Effect.option);
      if (Option.isNone(input)) {
        return yield* respondStoreError(
          send,
          frame.requestId,
          new InvalidStoreRequest({ message: `Invalid input for ${frame.op}.` }),
        );
      }
      const run = store[frame.op] as (value: unknown) => Effect.Effect<unknown, StoreError>;
      return yield* Effect.exit(run(input.value)).pipe(
        Effect.flatMap(exit => {
          if (Exit.isSuccess(exit)) {
            return send({ ok: true, requestId: frame.requestId, type: 'storeResponse', value: exit.value });
          }
          const failure = exit.cause.reasons.find(reason => reason._tag === 'Fail');
          return respondStoreError(
            send,
            frame.requestId,
            failure?._tag === 'Fail' ? failure.error : new StoreInternalError({}),
          );
        }),
        // Whatever the outcome, what was committed is announced (after the response).
        Effect.ensuring(publish),
      );
    }).pipe(
      // The database is not part of the hub's trace (root ADR 0002): its spans carry statement text.
      Effect.withTracerEnabled(false),
    );

  /** A store frame that did not decode still gets an answer, so a caller never waits on a request that was dropped. */
  const rejectUndecodableStoreFrame = (send: (message: object) => Effect.Effect<void>, frame: unknown) =>
    decodeStoreEnvelope(frame).pipe(
      Option.match({
        onNone: () => Effect.void,
        onSome: envelope =>
          respondStoreError(
            send,
            envelope.requestId ?? '',
            new InvalidStoreRequest({ message: 'The request could not be read.' }),
          ),
      }),
    );

  const onClientMessage = (
    clientId: number,
    send: (message: object) => Effect.Effect<void>,
    message: Exclude<ClientMessage, PatchSettingsFrame> | LegacyClientMessage,
    connection: Effect.Success<ReturnType<SessionSync['connect']>> | undefined,
  ) => {
    switch (message.type) {
      case 'register': {
        return send({ accepted: state.register(clientId, message.token), token: message.token, type: 'registered' });
      }
      case 'bind': {
        return Effect.sync(() => {
          state.bind(clientId, message.token, message.launchTarget, message.sessionId, message.parentSessionId);
        });
      }
      case 'revoke': {
        return Effect.sync(() => {
          state.revoke(clientId, message.token);
        });
      }
      case 'toolResult': {
        return state.resolve(clientId, message.requestId, { isError: message.isError, result: message.result });
      }
      case 'command':
      case 'commandChunk': {
        return connection === undefined
          ? send({ commandId: message.commandId, status: 'unavailable', type: 'commandResult' })
          : Effect.sync(() => {
              connection.handle(message);
            });
      }
      case 'subscribe':
      case 'unsubscribe':
      case 'feedAck':
      case 'selection': {
        return Effect.sync(() => {
          connection?.handle(message);
        });
      }
      case 'store': {
        // An import reads another home and can take seconds: it must not stall this client's other frames.
        return message.op === 'importFromPeer' || message.op === 'retryLegacyBranchImports'
          ? handleStoreRequest(send, message).pipe(Effect.forkIn(hubScope), Effect.asVoid)
          : handleStoreRequest(send, message);
      }
    }
  };

  const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
  const decodeCommandEnvelope = Schema.decodeUnknownOption(
    Schema.Struct({
      ...CommandEnvelope.fields,
      type: Schema.Literals(['command', 'commandChunk']),
    }),
  );
  const decodeSettingsEnvelope = Schema.decodeUnknownOption(PatchSettingsEnvelope);
  const decodePatchSettings = Schema.decodeUnknownOption(PatchSettingsFrame, { onExcessProperty: 'error' });
  const decodeClientMessage = Schema.decodeUnknownOption(
    legacyToolForwarding ? Schema.Union([ClientMessage, LegacyClientMessage]) : ClientMessage,
  );
  const decodeClientKind = Schema.decodeUnknownOption(ClientKind);
  const decodeAppSessionId = Schema.decodeUnknownOption(AppSessionId);

  const clientsRoute = HttpRouter.add(
    'GET',
    '/clients',
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const query = new URL(request.url, 'http://hub.local').searchParams;
      if (query.get('secret') !== options.secret) {
        return HttpServerResponse.text('Bad secret', { status: 401 });
      }
      if (query.get('protocolVersion') !== String(PROTOCOL_VERSION)) {
        return HttpServerResponse.text('Protocol version mismatch', { status: 426 });
      }
      if ((yield* Ref.get(status))._tag !== 'ready') {
        return HttpServerResponse.text('Hub not ready', { status: 503 });
      }
      const kind = decodeClientKind(query.get('clientKind'));
      if (Option.isNone(kind)) {
        return HttpServerResponse.text('Unknown client kind', { status: 400 });
      }
      const appSessionId = decodeAppSessionId(query.get('appSessionId'));
      if (Option.isNone(appSessionId)) {
        return HttpServerResponse.text('Bad app session id', { status: 400 });
      }
      // Same shape as an app session id: it keys Hub memory, so it is bounded too.
      const windowId = decodeAppSessionId(query.get('windowId'));
      if (Option.isNone(windowId)) {
        return HttpServerResponse.text('Bad window id', { status: 400 });
      }
      const socket = yield* request.upgrade;
      const write = yield* socket.writer;
      const tcp = request.source instanceof IncomingMessage ? request.source.socket : undefined;
      const limits = { ...DEFAULT_FEED_LIMITS, ...options.sync?.feedLimits };
      const delivery = yield* makeClientDelivery(
        wire => write.write(wire).pipe(Effect.ignore),
        tcp === undefined ? Effect.succeed(true) : awaitWritable(tcp, limits.stallMs),
        () => {
          if (tcp !== undefined) tcp.destroy();
          else Effect.runFork(write.write(new Socket.CloseEvent(1013, 'outbox full')).pipe(Effect.ignore));
        },
        limits.backlogBytes,
      );
      const send = (message: object) =>
        Effect.sync(() => {
          delivery.send(message);
        });
      const settingsDelivery = query.get('settings') === '1' && tcp !== undefined ? delivery.sendSettings : undefined;
      const clientId = state.addClient({
        appSessionId: appSessionId.value,
        close: write.write(new Socket.CloseEvent(1001, 'hub shutting down')).pipe(Effect.ignore),
        kind: kind.value,
        send: delivery.send,
      });
      yield* disarmIdle;
      yield* Effect.logInfo('Hub client connected').pipe(
        Effect.annotateLogs({ [APP_SESSION_ID]: appSessionId.value, [HUB_CLIENT_KIND]: kind.value }),
      );
      yield* Effect.gen(function* () {
        const pull = yield* Socket.readerString(socket);
        const connection =
          sync === undefined
            ? undefined
            : yield* Effect.acquireRelease(
                sync.connect({
                  appSessionId: appSessionId.value,
                  close: write.write(new Socket.CloseEvent(1013, 'feed stalled')).pipe(Effect.ignore),
                  send: delivery.send,
                  sendSettings: settingsDelivery,
                  windowId: windowId.value,
                }),
                current => current.disconnect,
              );
        // Keep this socket's settings requests and replies in arrival order, including invalid patches.
        const patches = Semaphore.makeUnsafe(1);
        const handleFrame = Effect.fnUntraced(function* (wire: string) {
          const parsed = decodeFrame(wire);
          if (Option.isNone(parsed)) return;
          const frame = parsed.value;
          const settingsRequest = decodeSettingsEnvelope(frame);
          if (Option.isSome(settingsRequest)) {
            const patch = decodePatchSettings(frame);
            const result = Option.isSome(patch) ? connection?.patchSettings(patch.value) : undefined;
            const respond = (
              result ??
              Effect.succeed({
                requestId: settingsRequest.value.requestId,
                status: Option.isSome(patch) ? 'unavailable' : 'invalid',
                type: 'patchSettingsResult',
              } as const)
            ).pipe(
              Effect.flatMap(reply =>
                Effect.sync(() => {
                  if (settingsDelivery === undefined) delivery.send(reply);
                  else settingsDelivery(reply);
                }),
              ),
            );
            yield* Effect.forkIn(patches.withPermit(respond), hubScope, { startImmediately: true });
            return;
          }
          const decoded = decodeClientMessage(frame);
          if (Option.isSome(decoded) && decoded.value.type !== 'patchSettings') {
            return yield* onClientMessage(clientId, send, decoded.value, connection);
          }
          const command = decodeCommandEnvelope(frame);
          return yield* Option.isSome(command)
            ? send({ commandId: command.value.commandId, status: 'invalid', type: 'commandResult' })
            : rejectUndecodableStoreFrame(send, frame);
        });
        while (true) {
          for (const frame of yield* pull) {
            yield* handleFrame(frame);
          }
        }
      }).pipe(
        Effect.scoped,
        Effect.ignore,
        Effect.ensuring(
          Effect.gen(function* () {
            yield* Effect.logInfo('Hub client disconnected').pipe(
              Effect.annotateLogs({ [APP_SESSION_ID]: appSessionId.value, [HUB_CLIENT_KIND]: kind.value }),
            );
            yield* state.removeClient(clientId);
            if (state.clientCount() === 0) {
              yield* armIdle;
            }
          }),
        ),
      );
      return HttpServerResponse.empty();
    }),
  );

  // Clients in a WebView probe this cross-origin before connecting; it only says what is listening and whether it is
  // ready. `code` is a closed enum, never a path or message: this route is unauthenticated with CORS `*`.
  const healthRoute = HttpRouter.add(
    'GET',
    '/health',
    Effect.gen(function* () {
      const current = yield* Ref.get(status);
      const payload: HealthPayload = {
        app: HUB_APP_ID,
        ...(current._tag === 'failed' ? { code: current.code } : {}),
        databaseIdentity: options.databaseIdentity,
        pid: process.pid,
        protocolVersion: PROTOCOL_VERSION,
        ready: current._tag === 'ready',
      };
      return HttpServerResponse.jsonUnsafe(payload, { headers: { 'access-control-allow-origin': '*' } });
    }),
  );

  // A client restarts a hub that failed its startup: it sends this (same secret as `/clients`), waits for the hub to go
  // away and launches a fresh one. Accepted only while not ready, so it can never stop a healthy hub other windows use.
  const shutdownRoute = HttpRouter.add(
    'POST',
    '/shutdown',
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const query = new URL(request.url, 'http://hub.local').searchParams;
      if (query.get('secret') !== options.secret) {
        return HttpServerResponse.text('Bad secret', { status: 401 });
      }
      if ((yield* Ref.get(status))._tag === 'ready') {
        return HttpServerResponse.text('Hub is ready', { status: 409 });
      }
      yield* Deferred.succeed(shutdownRequested, undefined);
      return HttpServerResponse.text('Shutting down', { status: 202 });
    }),
  );

  // The other profile's hub asks for a consistent copy of this database (the owner holds it exclusively, so nothing else
  // can read it). Same secret as `/clients`; the hub picks the path, never the caller.
  const snapshotRoute = HttpRouter.add(
    'POST',
    '/snapshot',
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const query = new URL(request.url, 'http://hub.local').searchParams;
      if (query.get('secret') !== options.secret) {
        return HttpServerResponse.text('Bad secret', { status: 401 });
      }
      const current = yield* Ref.get(database);
      if (Option.isNone(current) || options.home === undefined) {
        return HttpServerResponse.text('Database unavailable', { status: 503 });
      }
      const directory = join(options.home, 'tmp-snapshots');
      const staging = join(directory, `snapshot-${randomUUID()}.sqlite`);
      const bytes = yield* Effect.tryPromise(() => mkdir(directory, { recursive: true })).pipe(
        Effect.andThen(current.value.sql.backup(staging)),
        Effect.andThen(Effect.tryPromise(() => readFile(staging))),
        Effect.ensuring(
          Effect.promise(() =>
            Promise.all(
              ['', '-wal', '-shm', '-journal'].map(suffix =>
                rm(`${staging}${suffix}`, { force: true }).catch(() => undefined),
              ),
            ),
          ),
        ),
        Effect.option,
      );
      return Option.isSome(bytes)
        ? HttpServerResponse.uint8Array(bytes.value, { contentType: 'application/octet-stream' })
        : HttpServerResponse.text('Snapshot failed', { status: 500 });
    }),
  );

  // `allowedOrigins` left undefined: `layerHttp` refuses any request carrying an `Origin` header (DNS rebinding).
  const mcpLayer = McpServer.layerHttp({
    name: 'HOA Hub',
    path: '/mcp',
    protocols: MCP_PROTOCOLS,
    registrations: McpServer.toolkit(HubToolkit).pipe(
      Layer.provide(ToolHandlers),
      Layer.provide(
        makeToolCallTelemetry(token => {
          const caller = localMcp.caller(token);
          return caller === undefined
            ? state.telemetryAttributes(token)
            : sessionAttributes(caller.launchTarget, caller.sessionId, caller.parentSessionId);
        }).layer,
      ),
    ),
    version: '0.1.0',
  }).pipe(Layer.provide(BearerAuth.layer));

  const app = Layer.mergeAll(mcpLayer, clientsRoute, healthRoute, shutdownRoute, snapshotRoute);
  const serverLayer = NodeHttpServer.layer(createServer, {
    gracefulShutdownTimeout: '3 seconds',
    host: HUB_HOST,
    port: options.port,
    websocket: { maxPayload: MAX_CLIENT_FRAME_BYTES },
  });
  // `disableLogger`: the per-request `Sent HTTP response` log has no session id and is noise; each tool call logs once
  // (`Hub tool call`, see `toolCall.ts`).
  const served = HttpRouter.serve(app, {
    disableLogger: true,
    middleware: Effect.provideService(HttpServerRequest.MaxBodySize, ByteSize.bytes(MAX_MESSAGE_BYTES)),
  });
  // No automatic HTTP server span on any route (root ADR 0002 allows allowlisted attributes only): `/clients` has the hub
  // secret in its URL, and the other routes' spans record the URL, user agent, headers and client address. The
  // `hub.toolCall` span is the hub's tool-call trace.
  const noHttpTracing = Layer.succeed(HttpMiddleware.TracerDisabledWhen)(() => true);
  // Build outside the process-lifetime `runHubProcess` span: the request fibers inherit this context, and would all
  // join that one endless trace. Each request (and its `hub.toolCall`) starts its own.
  const context = yield* Layer.build(served.pipe(Layer.provide(noHttpTracing), Layer.provideMerge(serverLayer))).pipe(
    Effect.updateContext((current: Context.Context<Scope.Scope>) => Context.omit(Tracer.ParentSpan)(current)),
  );
  // Added after the server, so it runs before the server's own shutdown (finalizers run in reverse).
  yield* Effect.addFinalizer(() => state.closeAll);
  const { address } = Context.get(context, HttpServer.HttpServer);
  const port = 'port' in address ? address.port : options.port;
  boundPort = port;

  // Bound: now open the database. It lives as long as the hub; its outcome is the status `/health` reports.
  const scope = yield* Scope.Scope;
  yield* (options.prepareSettings ?? Effect.void).pipe(
    Effect.andThen(
      options.prepareSettings === undefined
        ? Effect.void
        : (harness?.prepareProviders.pipe(
            Effect.mapError(
              () => new StartupFailure({ code: 'settings-unavailable', detail: 'Could not prepare User settings' }),
            ),
          ) ?? Effect.void),
    ),
    Effect.andThen(options.database),
    Effect.provideService(Scope.Scope, scope),
    // SQL spans record statement text and the migrator's table; the hub's telemetry is allowlisted attributes only (root
    // ADR 0002), and the database is not part of the hub's trace.
    Effect.withTracerEnabled(false),
    Effect.tap(opened =>
      Ref.set(database, Option.some(opened)).pipe(
        Effect.andThen(sync?.refreshHistory() ?? Effect.void),
        Effect.andThen(sync?.refreshArchivedProjects ?? Effect.void),
        Effect.andThen(
          options.prepareSettings === undefined ? Effect.void : (harness?.startEnabledProviders ?? Effect.void),
        ),
        // Temporary: remove before the first beta (#645). Runs in the background so it never delays startup or requests.
        Effect.andThen(
          opened.worktreeConsolidation === undefined
            ? Effect.void
            : opened
                .worktreeConsolidation(change => state.broadcast({ change, type: 'storeChanged' }))
                .pipe(
                  Effect.andThen(
                    Option.match(opened.recovery, {
                      onNone: () => Effect.void,
                      onSome: recovery => recovery.markDirty,
                    }),
                  ),
                  Effect.forkIn(scope),
                ),
        ),
        // HOA Dev brings in the branch databases earlier builds left in `~/.hoa`, once, in the background.
        Effect.andThen(
          profile === 'dev' && options.peerHome !== undefined
            ? importOps(opened, change => state.broadcast({ change, type: 'storeChanged' }))
                .retryLegacyBranchImports({})
                .pipe(
                  Effect.andThen(
                    Option.match(opened.recovery, {
                      onNone: () => Effect.void,
                      onSome: recovery => recovery.markDirty,
                    }),
                  ),
                  Effect.ignoreCause({ log: true }),
                  Effect.forkIn(scope),
                )
            : Effect.void,
        ),
        // A recovery backup that starts or stops failing is announced, so clients show or clear their warning at once.
        Effect.andThen(
          Option.match(opened.recovery, {
            onNone: () => Effect.void,
            onSome: recovery =>
              Effect.gen(function* () {
                const flips = yield* PubSub.subscribe(recovery.failingChanges).pipe(
                  Effect.provideService(Scope.Scope, scope),
                );
                yield* Effect.forever(
                  PubSub.take(flips).pipe(
                    Effect.andThen(state.broadcast({ change: { ids: [], kind: 'backup' }, type: 'storeChanged' })),
                  ),
                ).pipe(Effect.forkIn(scope));
              }),
          }),
        ),
      ),
    ),
    Effect.tapError(failure =>
      Ref.set(status, { _tag: 'failed', code: failure.code }).pipe(
        Effect.andThen(
          Effect.logError('Hub startup failed', Redacted.make(failure.detail)).pipe(
            Effect.annotateLogs({ [HUB_STARTUP_CODE]: failure.code }),
          ),
        ),
      ),
    ),
    Effect.exit,
    Effect.flatMap(exit =>
      armIdle.pipe(
        Effect.andThen(Exit.isSuccess(exit) ? Ref.set(status, { _tag: 'ready' }) : Effect.void),
        Effect.andThen(Deferred.done(startup, exit)),
      ),
    ),
    Effect.forkIn(scope),
  );

  return {
    awaitIdle: Effect.race(Deferred.await(idle), Deferred.await(shutdownRequested)),
    awaitStartup: Deferred.await(startup),
    harness,
    port,
  } satisfies RunningHub;
});
