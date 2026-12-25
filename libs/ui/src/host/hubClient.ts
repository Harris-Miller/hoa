/**
 * Discover or launch the Hub, then maintain this window's authenticated `/clients` connection. The socket carries
 * commands, revisioned feeds, User settings, and store requests.
 */
import { appSessionId, WindowId } from '@lib/context-services';
import type { BuildTarget, HostServices, OS } from '@lib/context-services';
import { homeDisplayPath, resolveHome } from '@lib/hoa-home';
import { unsupportedReopenMessage } from '@lib/orchestration/harness/sessionLifecycle';
import { annotateLaunchTargetLogs } from '@lib/orchestration/harness/sessionTelemetry';
import {
  clientsQuery,
  databaseIdentity,
  Discovery,
  discoveryFilename,
  FEED_CHUNK_CHARS,
  feedKey,
  HealthPayload,
  HUB_HOST,
  HubMessage,
  LegacyHubMessage,
  makeFeedAssembler,
  MAX_CLIENT_FRAME_BYTES,
  PRODUCTION_DATABASE_FILE,
  PROTOCOL_VERSION,
  SettingsChangedFrame,
  STORE_OP_NAMES,
  StoreInternalError,
  StoreNotReady,
  StoreOps,
  toolLabel,
} from '@lib/orchestration/protocol';
import type {
  ClientKind,
  ClientMessage,
  CommandResult,
  LegacyClientMessage,
  PatchSettingsResult,
  StartupCode,
  StoreApi,
  StoreError,
  StoreInput,
  StoreOpName,
  StoreOutput,
  StoreResponseFrame,
  ToolCallMessage,
} from '@lib/orchestration/protocol';
import { HUB_TOOL } from '@lib/orchestration/telemetryKeys';
import { Deferred, Duration, Effect, Redacted, Schedule, Schema, Semaphore, Tracer } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { AsyncResult } from 'effect/reactivity';
import { Socket } from 'effect/socket';

import { handoffCompleted } from '../analytics/catalog.ts';
import { captureEvent } from '../analytics/trackEvent.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from '../atoms/backendState.atoms.ts';
import { handoffSourceKey, updateHandoffSource } from '../atoms/handoffState.atoms.ts';
import { publishHubFeed } from '../atoms/hubSessionProjection.ts';
import { currentUserSettings, userSettingsDocumentAtom } from '../atoms/userSettings/userSettingsDocument.atoms.ts';
import {
  lastFirstSendBlobIdAtom,
  offlineSelectionClearAtom,
  virtualSessionAtom,
} from '../atoms/virtualSession.atoms.ts';
import { reportClientError } from '../components/reportClientError.ts';
import { installHub, onHubRetryRequested, setHubAvailability } from './hubConnection.ts';
import type { HubConnection } from './hubConnection.ts';
import { hubControlAtom, hubFeedsAtom, hubSelectionAtom, hubSessionModeAtom } from './hubControl.ts';
import type { HubControl } from './hubControl.ts';
import { handleHubToolCall, registeredTokens } from './hubSessions.ts';
import { startupMessage } from './hubStartupMessage.ts';
import { emitHubStoreChange, installHubStore } from './hubStore.ts';
import type { HubToolContext } from './hubToolHandler.ts';
import { recordHubWire } from './hubWireLog.ts';
import { notifySessionAttention } from './notifyAttention.ts';

/** Why the hub cannot be used; `reason` is what the blocking screen shows. */
export class HubUnavailable extends Schema.TaggedError<HubUnavailable>()('HubUnavailable', {
  reason: Schema.String,
}) {}

/** An established connection dropped (hub exited or crashed): reconnect at once. */
class HubConnectionLost extends Schema.TaggedError<HubConnectionLost>()('HubConnectionLost', {}) {}

export type HubClientOptions<R> = HubToolContext & {
  readonly clientKind: ClientKind;
  readonly buildTarget?: BuildTarget;
  readonly port: number;
  readonly syncSettings?: boolean;
  readonly syncSessions?: boolean;
  /** Start a hub when none answers (the launcher); fails with why it cannot (Node missing, bundle missing…). */
  readonly startHub: Effect.Effect<void, HubUnavailable, R>;
};

/** How long a started hub gets to answer `/health` and publish its discovery file. */
const START_TIMEOUT = Duration.seconds(8);
/** How long a hub that bound its port gets to open (and migrate, and import into) its database. */
const READY_TIMEOUT = Duration.seconds(30);
/** A hub that fails its startup is stopped and started again this many times in a row, then the blocking screen stays up. */
const MAX_STARTUP_RESTARTS = 3;
/** The restart cycle in progress of one client: reset when a hub reaches ready and by the blocking screen's Retry. */
export interface RestartCycle {
  attempts: number;
  connection?: { readonly secret: string; readonly instance: symbol; handoffSequence: number };
}
/** How long a session RPC waits for the hub to confirm a new credential. */
const REGISTER_TIMEOUT = Duration.seconds(2);
/** How long a Hub store request waits for its response before it is reported as an internal error. */
const STORE_TIMEOUT = Duration.seconds(30);
/** A cross-home import snapshots and merges a whole database, possibly behind another import. */
const IMPORT_TIMEOUT = Duration.minutes(2);

/** A refused restore after a reconnect is retried this often, this many times in all (about 2 s). */
const RESTORE_RETRY_DELAY = Duration.millis(200);
const RESTORE_ATTEMPTS = 10;

type Probe =
  | { readonly _tag: 'absent' }
  | { readonly _tag: 'foreign' }
  | {
      readonly _tag: 'hub';
      /** Why its database could not be opened (a closed code); absent while it is starting or serving. */
      readonly code: StartupCode | undefined;
      readonly databaseIdentity: string | undefined;
      readonly pid: number;
      /** False while the hub opens, migrates or imports its database, or after that failed. */
      readonly ready: boolean;
      readonly version: number;
    };

/** What every hub version says about itself; an older hub answers with this alone. */
const HealthIdentity = Schema.Struct({
  app: HealthPayload.fields.app,
  pid: Schema.Number,
  protocolVersion: Schema.Number,
});
const decodeIdentity = Schema.decodeUnknownOption(HealthIdentity);
const decodeHealth = Schema.decodeUnknownOption(HealthPayload);

/** What answers on the hub port: nothing, something else, or a hub (and which protocol it speaks). */
const probe = (port: number): Effect.Effect<Probe> =>
  Effect.tryPromise(() => fetch(`http://${HUB_HOST}:${port}/health`, { signal: AbortSignal.timeout(1500) })).pipe(
    Effect.matchEffect({
      // Nothing accepted the connection.
      onFailure: () => Effect.succeed<Probe>({ _tag: 'absent' }),
      // Something answered; only a hub's identity payload makes it ours.
      onSuccess: response =>
        Effect.tryPromise(() => response.json() as Promise<unknown>).pipe(
          Effect.map((body): Probe => {
            const identity = decodeIdentity(body);
            if (!response.ok || identity._tag === 'None') return { _tag: 'foreign' };
            const health = decodeHealth(body);
            return {
              _tag: 'hub',
              code: health._tag === 'Some' ? health.value.code : undefined,
              databaseIdentity: health._tag === 'Some' ? health.value.databaseIdentity : undefined,
              pid: identity.value.pid,
              // A hub of another protocol is refused below; only a current one reports readiness.
              ready: health._tag === 'Some' && health.value.ready,
              version: identity.value.protocolVersion,
            };
          }),
          Effect.orElseSucceed((): Probe => ({ _tag: 'foreign' })),
        ),
    }),
  );

/** The reasons shown on the blocking screen that more than one place reports. */
const portSetting = (target: BuildTarget): string =>
  `"${target === 'dev' ? 'devHubPort' : 'hubPort'}" in ${homeDisplayPath(target)}/settings.json`;
const differentDatabase = (port: number, target: BuildTarget): string =>
  `Another HOA hub (the other build, or a different database) is using port ${port}. Set a free port in ${portSetting(target)}.`;
const hubDidNotStart = (target: BuildTarget): string =>
  `The HOA hub did not start. Its log is at ${homeDisplayPath(target)}/logs/hub.log.`;

const readDiscovery = (target: BuildTarget) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const raw = yield* fs.readFileString(path.join(yield* resolveHome(target), discoveryFilename(target)));
    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Discovery))(raw);
  });

type HubProbe = Extract<Probe, { readonly _tag: 'hub' }>;

/** The hub's `/health` until it is ready or has a startup code, or goes away. */
const awaitSettledHealth = (port: number) =>
  probe(port).pipe(
    Effect.repeat({
      schedule: Schedule.spaced('200 millis'),
      until: next => next._tag !== 'hub' || next.ready || next.code !== undefined,
    }),
    Effect.timeoutOption(READY_TIMEOUT),
  );

/**
 * A hub that is ready. One still opening its database is waited for (longer than the 8 s a bare start gets). One that
 * failed its startup keeps serving its closed code: it is asked to shut down (`POST /shutdown`, same secret as `/clients`,
 * accepted only while not ready), waited out, and started again through the normal launcher, which re-runs the whole startup.
 * At most {@link MAX_STARTUP_RESTARTS} times in a row, then the reason stays on the blocking screen until Retry.
 */
const settledHub = Effect.fnUntraced(function* <R>(options: HubClientOptions<R>, cycle: RestartCycle, first: HubProbe) {
  let hub: HubProbe = first;
  const target = options.buildTarget ?? 'prod';
  const expected = databaseIdentity(PRODUCTION_DATABASE_FILE, target);
  const log = `${homeDisplayPath(target)}/logs/hub.log`;
  while (!hub.ready) {
    if (hub.databaseIdentity !== expected) {
      return yield* new HubUnavailable({ reason: differentDatabase(options.port, target) });
    }
    if (hub.code === undefined) {
      const next = yield* awaitSettledHealth(options.port);
      if (next._tag === 'None') {
        return yield* new HubUnavailable({
          reason: `The HOA hub is taking too long to open its database. Its log is at ${log}.`,
        });
      }
      if (next.value._tag !== 'hub') {
        return yield* new HubUnavailable({
          reason: `The HOA hub stopped while opening its database. Its log is at ${log}.`,
        });
      }
      hub = next.value;
    } else {
      const { code, pid } = hub;
      if (cycle.attempts >= MAX_STARTUP_RESTARTS) {
        return yield* new HubUnavailable({ reason: startupMessage(code, target) });
      }
      cycle.attempts += 1;
      yield* Effect.logWarning('Hub failed its startup; restarting it', code);
      const expectedIdentity = hub.databaseIdentity;
      const discovery = yield* readDiscovery(target).pipe(
        Effect.filterOrFail(
          candidate => candidate.pid === pid && candidate.databaseIdentity === expectedIdentity,
          () => new HubUnavailable({ reason: startupMessage(code, target) }),
        ),
        Effect.retry({ schedule: Schedule.spaced('200 millis'), times: 10 }),
        Effect.mapError(() => new HubUnavailable({ reason: startupMessage(code, target) })),
      );
      yield* Effect.tryPromise(() =>
        fetch(`http://${HUB_HOST}:${options.port}/shutdown?secret=${encodeURIComponent(discovery.secret)}`, {
          method: 'POST',
          signal: AbortSignal.timeout(3000),
        }),
      ).pipe(Effect.ignore);
      const gone = yield* probe(options.port).pipe(
        Effect.repeat({ schedule: Schedule.spaced('150 millis'), until: next => next._tag === 'absent' }),
        Effect.timeoutOption(Duration.seconds(8)),
      );
      if (gone._tag === 'None') {
        return yield* new HubUnavailable({ reason: startupMessage(code, target) });
      }
      yield* Effect.sleep(Duration.millis(300 * cycle.attempts));
      yield* options.startHub;
      const started = yield* probe(options.port).pipe(
        Effect.repeat({ schedule: Schedule.spaced('200 millis'), until: next => next._tag !== 'absent' }),
        Effect.timeoutOption(START_TIMEOUT),
      );
      if (started._tag === 'None' || started.value._tag !== 'hub') {
        return yield* new HubUnavailable({ reason: hubDidNotStart(target) });
      }
      hub = started.value;
    }
  }
  return hub;
});

/** A hub answering on `port` with a matching protocol, and its discovery record; starts one if none answers. */
const ensureHub = Effect.fnUntraced(function* <R>(
  options: HubClientOptions<R>,
  cycle: RestartCycle,
): Effect.fn.Return<Discovery, HubUnavailable, R | FileSystem | Path | OS> {
  const target = options.buildTarget ?? 'prod';
  const expected = databaseIdentity(PRODUCTION_DATABASE_FILE, target);
  let found = yield* probe(options.port);
  if (found._tag === 'absent') {
    yield* Effect.logInfo('No hub answering; starting one', options.port);
    yield* options.startHub;
    // Wait until it binds and publishes the discovery file (the bind happens first).
    found = yield* probe(options.port).pipe(
      Effect.repeat({ schedule: Schedule.spaced('200 millis'), until: next => next._tag !== 'absent' }),
      Effect.timeoutOption(START_TIMEOUT),
      Effect.map(next => (next._tag === 'Some' ? next.value : found)),
    );
  }
  switch (found._tag) {
    case 'absent': {
      return yield* new HubUnavailable({ reason: hubDidNotStart(target) });
    }
    case 'foreign': {
      return yield* new HubUnavailable({
        reason: `Another program is using port ${options.port}, which the HOA hub needs. Quit that program, or set ${portSetting(target)} to a free port and reopen every HOA window.`,
      });
    }
    case 'hub': {
      // No takeover: a mismatched hub exits by itself once its own clients are gone, and the reconnect loop then
      // starts one this version speaks (root ADR 0003).
      if (found.version < PROTOCOL_VERSION) {
        return yield* new HubUnavailable({
          reason: `An older HOA window is running the HOA hub (protocol ${found.version}; this window needs ${PROTOCOL_VERSION}). Close the older HOA windows; this one reconnects by itself.`,
        });
      }
      if (found.version > PROTOCOL_VERSION) {
        return yield* new HubUnavailable({
          reason: `A newer HOA window is running the HOA hub (protocol ${found.version}; this window speaks ${PROTOCOL_VERSION}). Update this app, or close the newer windows.`,
        });
      }
      if (found.databaseIdentity !== expected) {
        return yield* new HubUnavailable({ reason: differentDatabase(options.port, target) });
      }
    }
  }
  // The hub binds before it opens its database: wait for it to be ready, restarting it when it failed its startup.
  if (found._tag !== 'hub') {
    return yield* new HubUnavailable({ reason: hubDidNotStart(target) });
  }
  const hub = yield* settledHub(options, cycle, found);
  if (hub.databaseIdentity !== expected) {
    return yield* new HubUnavailable({ reason: differentDatabase(options.port, target) });
  }
  cycle.attempts = 0;
  // The hub binds before it writes its discovery file, and a crashed hub leaves its file behind: wait for this
  // hub's own file rather than connect with a dead hub's secret.
  const { pid } = hub;
  return yield* readDiscovery(target).pipe(
    Effect.filterOrFail(
      discovery => discovery.pid === pid && discovery.port === options.port && discovery.databaseIdentity === expected,
      () => new HubUnavailable({ reason: 'The HOA hub did not publish its connection details. Retrying.' }),
    ),
    Effect.retry({ schedule: Schedule.spaced('200 millis'), times: 25 }),
    Effect.mapError(error =>
      error._tag === 'HubUnavailable'
        ? error
        : new HubUnavailable({
            reason: `Could not read the HOA hub connection details (${homeDisplayPath(target)}/${discoveryFilename(target)}). Retrying.`,
          }),
    ),
  );
});

/**
 * Handle a routed tool call as a child of the hub's `hub.toolCall` span (when the hub sent its trace context), so the
 * hub's span and the Harness's handling are one trace. Ids and the allowlisted tool name only (root ADR 0002).
 */
const withHubTrace = (call: ToolCallMessage) =>
  Effect.withSpan('hub.handleToolCall', {
    attributes: { [HUB_TOOL]: toolLabel(call.tool) },
    ...(call.trace === undefined ? {} : { parent: Tracer.externalSpan(call.trace) }),
  });

/**
 * What the Developer panel's wire log keeps of a frame: Hub store frames only as their kind, request id and outcome, never
 * their data (paths, titles, whole sessions), and without growing the log by megabytes.
 */
const wireSummary = (message: ClientMessage | HubMessage | LegacyClientMessage | LegacyHubMessage): unknown => {
  switch (message.type) {
    // Settings and Session sync frames carry private values. Keep only their kind (ADRs 0002 and 0009).
    case 'command':
    case 'commandChunk':
    case 'commandResult':
    case 'selectionChanged':
    case 'attention':
    case 'patchSettings':
    case 'patchSettingsResult':
    case 'settingsChanged':
    case 'settingsChunk':
    case 'feedAck':
    case 'feedChunk':
    case 'selection':
    case 'subscribe':
    case 'unsubscribe':
    case 'windowRestored': {
      return { type: message.type };
    }
    case 'store': {
      return { op: message.op, requestId: message.requestId, type: message.type };
    }
    case 'storeResponse': {
      return { ok: message.ok, requestId: message.requestId, type: message.type };
    }
    case 'storeChanged': {
      return { ids: message.change.ids.length, kind: message.change.kind, type: message.type };
    }
    default: {
      return message;
    }
  }
};

/** One connection: connect, install, serve until the socket drops (always ends in `HubUnavailable`). */
const connectOnce = Effect.fnUntraced(function* <R>(options: HubClientOptions<R>, cycle: RestartCycle) {
  const discovery = yield* ensureHub(options, cycle);
  const windowId = yield* WindowId;
  const url = `ws://${HUB_HOST}:${options.port}/clients?${clientsQuery({ appSessionId, clientKind: options.clientKind, secret: discovery.secret, settings: options.syncSettings === true, windowId })}`;
  const socket = yield* Socket.makeWebSocket(url).pipe(Effect.provide(Socket.layerWebSocketConstructorGlobal));
  // The reader dials and waits for open; the writer is only usable after that.
  const pull = yield* Socket.readerString(socket).pipe(
    Effect.mapError(() => new HubUnavailable({ reason: 'Could not connect to the HOA hub. Retrying.' })),
  );
  const writer = yield* socket.writer;
  const send = (message: ClientMessage | LegacyClientMessage) =>
    Effect.andThen(
      Effect.sync(() => {
        recordHubWire('sent', wireSummary(message));
      }),
      writer.write(JSON.stringify(message)).pipe(Effect.ignore),
    );

  const { registry } = options;
  const replacedHub = cycle.connection !== undefined && cycle.connection.secret !== discovery.secret;
  if (cycle.connection?.secret !== discovery.secret) {
    cycle.connection = { secret: discovery.secret, instance: Symbol('HOA Hub'), handoffSequence: 0 };
  }
  const { connection } = cycle;
  const assembler = makeFeedAssembler();
  const updateFeed = (
    feed: Parameters<HubControl['subscribe']>[0],
    update: ReturnType<typeof assembler.accept> | undefined,
  ) => {
    const key = feedKey(feed);
    registry.modify(hubFeedsAtom, prior => {
      const next = new Map(prior);
      next.set(key, {
        ref: feed,
        state: update?._tag === 'Applied' ? update.state : prior.get(key)?.state,
        recovering: update?._tag !== 'Applied',
      });
      return [undefined, next];
    });
  };
  const commandPending = new Map<string, Deferred.Deferred<CommandResult | undefined>>();
  const settingsPending = new Map<string, Deferred.Deferred<PatchSettingsResult | undefined>>();
  const commandWire = Semaphore.makeUnsafe(1);
  let selectionRequested = false;
  const control: HubControl = {
    instance: connection.instance,
    select: selected =>
      Effect.suspend(() => {
        selectionRequested = true;
        return send({ selected, type: 'selection' });
      }),
    subscribe: feed =>
      Effect.sync(() => {
        updateFeed(feed, undefined);
      }).pipe(Effect.andThen(send({ feed, type: 'subscribe' }))),
    unsubscribe: feed =>
      Effect.sync(() => {
        registry.modify(hubFeedsAtom, prior => {
          const next = new Map(prior);
          next.delete(feedKey(feed));
          return [undefined, next];
        });
      }).pipe(Effect.andThen(send({ feed, type: 'unsubscribe' }))),
    command: (input, commandId = crypto.randomUUID()) =>
      Effect.gen(function* () {
        if (input.op === 'firstSend' || (input.op === 'activate' && input.input.keepSelection !== true)) {
          selectionRequested = true;
        }
        const answer = Deferred.makeUnsafe<CommandResult | undefined>();
        commandPending.set(commandId, answer);
        const span = yield* Effect.option(Effect.currentSpan);
        const trace =
          span._tag === 'None'
            ? {}
            : {
                trace: { sampled: span.value.sampled, spanId: span.value.spanId, traceId: span.value.traceId },
              };
        const frame = { ...input, ...trace, commandId, type: 'command' } as const;
        const wire = JSON.stringify(frame);
        if (new TextEncoder().encode(wire).byteLength <= MAX_CLIENT_FRAME_BYTES) {
          yield* send(frame);
        } else {
          yield* commandWire.withPermit(
            Effect.gen(function* () {
              const count = Math.ceil(wire.length / FEED_CHUNK_CHARS);
              if (count > 32) {
                yield* Deferred.succeed(answer, { commandId, status: 'image-failed', type: 'commandResult' });
                return;
              }
              for (let index = 0; index < count; index += 1) {
                const start = index * FEED_CHUNK_CHARS;
                yield* send({
                  commandId,
                  count,
                  data: wire.slice(start, start + FEED_CHUNK_CHARS),
                  index,
                  type: 'commandChunk',
                });
              }
            }).pipe(Effect.uninterruptible),
          );
        }
        return yield* Deferred.await(answer);
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            commandPending.delete(commandId);
          }),
        ),
        Effect.timeoutOption('5 minutes'),
        Effect.map(result => (result._tag === 'Some' ? result.value : undefined)),
      ),
    patchSettings: edit =>
      Effect.gen(function* () {
        const requestId = crypto.randomUUID();
        const answer = Deferred.makeUnsafe<PatchSettingsResult | undefined>();
        settingsPending.set(requestId, answer);
        yield* send(
          edit === 'resetPreferences'
            ? { requestId, patch: {}, resetPreferences: true, type: 'patchSettings' }
            : { requestId, patch: edit, type: 'patchSettings' },
        );
        const result = yield* Deferred.await(answer).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              settingsPending.delete(requestId);
            }),
          ),
          Effect.timeoutOption(STORE_TIMEOUT),
        );
        return result._tag === 'Some' ? result.value : undefined;
      }),
  };
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (registry.get(hubControlAtom) === control) {
        registry.set(hubControlAtom, undefined);
        for (const feed of registry.get(hubFeedsAtom).values()) updateFeed(feed.ref, undefined);
      }
      for (const answer of commandPending.values()) Deferred.doneUnsafe(answer, Effect.succeed(undefined));
      for (const answer of settingsPending.values()) Deferred.doneUnsafe(answer, Effect.succeed(undefined));
    }),
  );
  if (options.syncSessions === true && registry.get(offlineSelectionClearAtom)) {
    yield* control.select(null);
    registry.set(offlineSelectionClearAtom, false);
  }
  registry.set(hubControlAtom, control);

  /** token → the hub's answer to its `register`. */
  const answers = new Map<string, Deferred.Deferred<boolean>>();
  /** request id → the hub's response to a Hub store request. */
  const storePending = new Map<string, Deferred.Deferred<StoreResponseFrame>>();

  const storeCall = <Name extends StoreOpName>(
    name: Name,
    input: StoreInput<Name>,
  ): Effect.Effect<StoreOutput<Name>, StoreError> =>
    Effect.gen(function* () {
      const requestId = crypto.randomUUID();
      const answer = Deferred.makeUnsafe<StoreResponseFrame>();
      storePending.set(requestId, answer);
      yield* send({ input, op: name, requestId, type: 'store' });
      const response = yield* Deferred.await(answer).pipe(
        Effect.timeoutOption(
          name === 'importFromPeer' || name === 'retryLegacyBranchImports' ? IMPORT_TIMEOUT : STORE_TIMEOUT,
        ),
        Effect.ensuring(Effect.sync(() => storePending.delete(requestId))),
      );
      if (response._tag === 'None') {
        return yield* new StoreInternalError({});
      }
      if (!response.value.ok) {
        return yield* response.value.error;
      }
      return yield* Schema.decodeUnknownEffect(StoreOps[name].output)(response.value.value).pipe(
        Effect.mapError(() => new StoreInternalError({})),
        Effect.map(value => value as StoreOutput<Name>),
      );
    });
  const storeApi = Object.fromEntries(
    STORE_OP_NAMES.map(name => [name, (input: never) => storeCall(name, input)]),
  ) as unknown as StoreApi;
  const hub: HubConnection = {
    bind: (token, launchTarget, sessionId, parentSessionId) =>
      send({
        launchTarget,
        ...(parentSessionId === undefined ? {} : { parentSessionId }),
        sessionId,
        token,
        type: 'bind',
      }),
    mcpUrl: `http://${HUB_HOST}:${options.port}/mcp`,
    register: token =>
      Effect.gen(function* () {
        const answer = Deferred.makeUnsafe<boolean>();
        answers.set(token, answer);
        yield* send({ token, type: 'register' });
        return yield* Deferred.await(answer).pipe(
          Effect.timeoutOption(REGISTER_TIMEOUT),
          Effect.map(result => result._tag === 'Some' && result.value),
          Effect.ensuring(Effect.sync(() => answers.delete(token))),
        );
      }),
    revoke: token => send({ token, type: 'revoke' }),
  };

  // A hub restart is invisible to sessions: re-register every credential this Harness still owns. Frames are
  // ordered, so these land before any registration a session RPC makes once the connection is installed.
  // The hub may still own a token through our previous socket (it has not seen that close yet) and refuse it, so a
  // refused restore is retried; the bind follows once the hub accepts.
  const restoring = new Map<string, number>();
  if (options.syncSessions !== true) {
    for (const { token } of registeredTokens()) {
      restoring.set(token, 1);
      yield* send({ token, type: 'register' });
    }
    yield* installHub(hub);
  }
  // Whatever the socket ends with, a request still waiting never hangs.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const [requestId, answer] of storePending) {
        Deferred.doneUnsafe(
          answer,
          Effect.succeed({ error: new StoreNotReady({}), ok: false, requestId, type: 'storeResponse' }),
        );
      }
    }),
  );
  yield* installHubStore(storeApi);
  if (options.syncSessions === true) {
    yield* control.subscribe({ kind: 'summary' });
    for (const { ref } of registry.get(hubFeedsAtom).values()) {
      if (ref.kind === 'session') yield* control.subscribe(ref);
    }
    const selected = registry.get(selectedAtom);
    if (replacedHub && selected?._tag === 'Session' && selected.launchTarget !== undefined) {
      yield* control
        .command({
          op: 'activate',
          input: {
            launchTarget: selected.launchTarget,
            sessionId: selected.sessionId,
          },
        })
        .pipe(Effect.forkScoped);
    }
  }
  setHubAvailability({ _tag: 'available' });
  yield* Effect.logInfo('Hub client connected', { clientKind: options.clientKind, port: options.port });

  const decode = Schema.decodeUnknownEffect(
    Schema.fromJsonString(options.syncSessions === true ? HubMessage : Schema.Union([HubMessage, LegacyHubMessage])),
  );
  const restored = Effect.fnUntraced(function* (token: string, accepted: boolean) {
    const attempt = restoring.get(token);
    const credential = registeredTokens().find(entry => entry.token === token);
    if (attempt === undefined) {
      return;
    }
    if (credential === undefined) {
      restoring.delete(token);
      return;
    }
    if (accepted) {
      restoring.delete(token);
      if (credential.sessionId !== undefined) {
        yield* hub.bind(token, credential.launchTarget, credential.sessionId, credential.parentSessionId);
      }
      return;
    }
    if (attempt >= RESTORE_ATTEMPTS) {
      restoring.delete(token);
      yield* Effect.logWarning('Hub refused to restore a session credential').pipe(
        annotateLaunchTargetLogs(credential.launchTarget),
      );
      return;
    }
    restoring.set(token, attempt + 1);
    yield* Effect.sleep(RESTORE_RETRY_DELAY).pipe(Effect.andThen(send({ token, type: 'register' })), Effect.forkScoped);
  });
  let settingsTransfer: { readonly revision: number; readonly count: number; readonly parts: string[] } | undefined;
  const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(SettingsChangedFrame));
  const publishSettings = (message: SettingsChangedFrame) => {
    if (options.syncSettings === true) {
      options.registry.set(userSettingsDocumentAtom, AsyncResult.success(message.settings));
    }
  };
  const dispatch = (message: HubMessage | LegacyHubMessage) => {
    switch (message.type) {
      case 'attention': {
        if (options.syncSessions !== true) return Effect.void;
        if (message.event.kind === 'handoff-completed') {
          const { launchTarget, mode, sequence, source } = message.event;
          return Effect.suspend(() => {
            if (sequence <= connection.handoffSequence) return Effect.void;
            connection.handoffSequence = sequence;
            if (source !== undefined) {
              updateHandoffSource(registry, handoffSourceKey(source.launchTarget, source.sessionId), () => ({
                archiveOffer: true,
                ...(source.projectId === undefined ? {} : { projectId: source.projectId }),
              }));
            }
            return captureEvent(handoffCompleted(launchTarget, mode));
          }).pipe(Effect.uninterruptible, Effect.forkScoped);
        }
        const { launchTarget, sessionId } = message.event;
        return notifySessionAttention(
          currentUserSettings(registry),
          registry.get(backendHarnessSnapshotAtom(launchTarget)),
          launchTarget,
          sessionId,
          message.event,
        ).pipe(Effect.forkScoped);
      }
      case 'windowRestored':
      case 'selectionChanged':
        return Effect.gen(function* () {
          registry.set(hubSelectionAtom, message.selected);
          if (options.syncSessions !== true) return;
          if (message.type === 'windowRestored' && selectionRequested) return;
          const selection = registry.get(selectedAtom);
          const reopen = message.type === 'windowRestored' ? message.reopen : undefined;
          if (message.type === 'windowRestored' && selection?._tag === 'Virtual') {
            const attempted = registry.get(lastFirstSendBlobIdAtom);
            if (attempted !== undefined && registry.get(virtualSessionAtom)?.id !== attempted) {
              return;
            }
            if (reopen !== undefined && attempted === undefined) return;
          }
          if (reopen !== undefined) {
            yield* control.command({ op: 'activate', input: reopen }).pipe(
              Effect.tap(result =>
                Effect.sync(() => {
                  if (result?.reopenUnsupported === true) {
                    reportClientError(new Error(unsupportedReopenMessage));
                  }
                }),
              ),
              Effect.forkScoped({ startImmediately: true }),
            );
          } else if (message.selected === null) {
            if (registry.get(selectedAtom)?._tag === 'Session') registry.set(selectedAtom, undefined);
          } else {
            registry.set(selectedAtom, { ...message.selected, _tag: 'Session' });
            const feed = { kind: 'session', ...message.selected } as const;
            if (!registry.get(hubFeedsAtom).has(feedKey(feed))) yield* control.subscribe(feed);
          }
        });
      case 'feedChunk':
        return Effect.gen(function* () {
          yield* send({ seq: message.seq, type: 'feedAck' });
          if (!registry.get(hubFeedsAtom).has(feedKey(message.feed))) return;
          const update = assembler.accept(message);
          if (update._tag === 'Partial') {
            if (message.payload === 'snapshot' && message.index === 0) updateFeed(message.feed, update);
            return;
          }
          updateFeed(message.feed, update);
          if (update._tag === 'Gap') yield* control.subscribe(message.feed);
          else if (options.syncSessions === true) publishHubFeed(registry, message.feed, update.state);
        });
      case 'commandResult':
        return Effect.sync(() => {
          const answer = commandPending.get(message.commandId);
          if (answer !== undefined) Deferred.doneUnsafe(answer, Effect.succeed(message));
        });
      case 'patchSettingsResult':
        return Effect.sync(() => {
          const answer = settingsPending.get(message.requestId);
          if (answer !== undefined) Deferred.doneUnsafe(answer, Effect.succeed(message));
        });
      case 'settingsChanged':
        return Effect.sync(() => {
          publishSettings(message);
        });
      case 'settingsChunk':
        return Effect.sync(() => {
          if (message.index === 0) settingsTransfer = { revision: message.revision, count: message.count, parts: [] };
          const transfer = settingsTransfer;
          if (
            transfer?.revision !== message.revision ||
            transfer.count !== message.count ||
            transfer.parts.length !== message.index
          ) {
            settingsTransfer = undefined;
            return;
          }
          transfer.parts.push(message.data);
          if (transfer.parts.length === transfer.count) {
            settingsTransfer = undefined;
            const decoded = decodeSettings(transfer.parts.join(''));
            if (decoded._tag === 'Some') publishSettings(decoded.value);
          }
        });
      default:
        break;
    }
    if ((message.type === 'registered' || message.type === 'toolCall') && options.syncSessions === true) {
      return Effect.void;
    }
    return message.type === 'storeResponse'
      ? Effect.sync(() => {
          const answer = storePending.get(message.requestId);
          if (answer !== undefined) {
            Deferred.doneUnsafe(answer, Effect.succeed(message));
          }
        })
      : message.type === 'storeChanged'
        ? Effect.sync(() => {
            emitHubStoreChange(message.change);
          })
        : message.type === 'registered'
          ? Effect.suspend(() => {
              const answer = answers.get(message.token);
              if (answer === undefined) {
                return restored(message.token, message.accepted);
              }
              Deferred.doneUnsafe(answer, Effect.succeed(message.accepted));
              return Effect.void;
            })
          : handleHubToolCall(message, { registry: options.registry }).pipe(
              withHubTrace(message),
              // A defect in a handler still answers the call rather than hanging it: `null` fails the hub's result schema (an
              // internal error) and, unlike `undefined`, survives JSON serialization onto the wire.
              Effect.catchCause(cause =>
                Effect.logError('Hub tool handler failed', Redacted.make(cause)).pipe(
                  Effect.as({ isError: false, value: null }),
                ),
              ),
              Effect.flatMap(result =>
                send({
                  isError: result.isError,
                  requestId: message.requestId,
                  result: result.value,
                  type: 'toolResult',
                }),
              ),
              Effect.forkScoped,
            );
  };
  while (true) {
    const frames = yield* pull.pipe(Effect.mapError(() => new HubConnectionLost()));
    for (const frame of frames) {
      const incoming = yield* decode(frame).pipe(Effect.option);
      if (incoming._tag === 'Some') {
        recordHubWire('received', wireSummary(incoming.value));
        yield* dispatch(incoming.value);
      }
    }
  }
}, Effect.scoped);

/**
 * Keep this Harness connected to the hub for the Scope's lifetime, publishing availability through
 * `setHubAvailability`. A dropped connection reconnects at once (starting a new hub if the old one died); repeated
 * failures back off, and the blocking screen clears by itself once the hub becomes reachable.
 */
export const runHubClient = <R>(
  options: HubClientOptions<R>,
  cycle: RestartCycle = { attempts: 0 },
): Effect.Effect<never, never, R | FileSystem | HostServices | OS | Path> =>
  Effect.gen(function* () {
    setHubAvailability({ _tag: 'connecting' });
    options.registry.set(hubSessionModeAtom, options.syncSessions === true);
    let failures = 0;
    // The blocking screen's Retry: a fresh cycle of startup restarts, and no more waiting out the backoff.
    let wake: (() => void) | undefined;
    const stopWatchingRetry = onHubRetryRequested(() => {
      cycle.attempts = 0;
      failures = 0;
      wake?.();
    });
    yield* Effect.addFinalizer(() => Effect.sync(stopWatchingRetry));
    const backoff = (delay: Duration.Duration) =>
      Effect.race(
        Effect.sleep(delay),
        Effect.callback<undefined>(resume => {
          wake = () => {
            resume(Effect.succeed(undefined));
          };
          return Effect.sync(() => {
            wake = undefined;
          });
        }),
      );
    while (true) {
      const error = yield* Effect.flip(connectOnce(options, cycle));
      if (error._tag === 'HubConnectionLost') {
        failures = 0;
        yield* Effect.logWarning('Hub connection lost; reconnecting');
        setHubAvailability({ _tag: 'connecting' });
      } else {
        failures += 1;
        yield* Effect.logWarning('Hub unavailable', Redacted.make(error.reason));
        setHubAvailability({ _tag: 'unavailable', reason: error.reason });
        yield* backoff(Duration.min(Duration.seconds(2 ** (failures - 1)), Duration.seconds(30)));
      }
    }
  }).pipe(Effect.scoped);
