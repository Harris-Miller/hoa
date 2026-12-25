/**
 * Backend connection: the live ACP Connection per launch target and the state that lives exactly as long (RPC
 * handles, prompt spans, subagent links, Lazy hydrate sink). Registered only by `registerBackendConnection`, for the
 * lifetime of a Scope; agent handles stay private to this module. The scope closes on Stop (Restart, Disable, Sign in,
 * runtime Install or Remove, Recheck), on a failed bootstrap attempt before its retry, and on the last failed attempt.
 * A Provider process that dies after `ready` ends that attempt and releases the same registration.
 */
import type { AcpAgentConnection, AirForkMeta, ContentBlock, StopReason } from '@lib/effect-acp';
import { Clock, Effect, Exit, Redacted, Schedule, Schema } from 'effect';
import type { Scope, Tracer } from 'effect';

import { sessionAttributes } from '../telemetryKeys.ts';
import { forkSourceTelemetry, promptResponseTelemetry } from './acpTelemetry.ts';
import { AgentCapabilityMissing } from './agentCapabilities.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { agentLaunchTargetLabel } from './agentLaunchTarget.ts';
import { rootAncestor } from './ancestry.ts';
import type { ConfigIndexEvent } from './configOptionIndexHydrate.ts';
import { isTransportFailure } from './configProbe.ts';
import type { ConfigOptionIndex } from './configProbe.ts';
import type { ForkPoint } from './forkPoint.ts';
import { listSessionPage } from './listSessionPages.ts';
import type { McpSessions } from './mcpSessions.ts';
import type { PromptTurn } from './promptTurnTelemetry.ts';
import {
  closeOrphanedToolCalls,
  makePromptTurn,
  promptTurnSummary,
  recordCancelRequested,
  takeDueTurnAlarms,
} from './promptTurnTelemetry.ts';
import { normalizeSessionDirectories } from './sessionDirectories.ts';
import type { SessionDirectories } from './sessionDirectories.ts';
import { normalizeSystemPrompt, systemPromptRefusal, systemPromptWire } from './sessionSystemPrompt.ts';
import type { SessionSystemPrompt, SystemPromptRefused } from './sessionSystemPrompt.ts';
import { annotateLaunchTargetLogs, annotateNewSessionLogs, annotateSessionLogs } from './sessionTelemetry.ts';

/** The `session/list` params a launch target's listing sends (scope is decided by the caller). */
type ListSessionsPayload = Parameters<AcpAgentConnection['agent']['session/list']>[0];

/** What a Backend connection reports to its owner (the Harness event fold). */
export type BackendConnectionReports = {
  /** Lazy hydrate: one live ACP response to fold into the Config option index. */
  readonly onConfigIndexEvent: (event: ConfigIndexEvent) => void;
  /** Runs once when the registration's scope closes, after the connection became unreachable. Must not throw. */
  readonly onConnectionLost: () => void;
  /** MCP credentials of the sessions on this connection. */
  readonly mcp: McpSessions;
};

type ConnectionHandles = Pick<
  AcpAgentConnection,
  | 'agent'
  | 'notify'
  | 'sessionArchive'
  | 'sessionFork'
  | 'sessionRename'
  | 'sessionRewind'
  | 'sessionSteering'
  | 'sessionUnarchive'
>;

type BackendConnection = ConnectionHandles & {
  /** The Agent advertised `sessionCapabilities.additionalDirectories`, so session requests may carry them. */
  additionalDirectories: boolean;
  /** The Agent advertised `sessionCapabilities.systemPrompt`, so session requests may carry an appended system prompt. */
  systemPrompt: boolean;
  /** The Agent advertised AIR `sessionRewind`, so `_session/rewind` may be sent. */
  rewind: boolean;
  /** The Agent advertised `mcpCapabilities.http`, so the hub can be injected as an MCP server. */
  mcpHttp: boolean;
  readonly onConfigIndexEvent: BackendConnectionReports['onConfigIndexEvent'];
  readonly mcp: McpSessions;
  /** In-flight Prompt turns by session id: their span parents turn-correlated Agent→Client work. */
  readonly promptTurns: Map<string, PromptTurn>;
  /** Bumped when a Rescan replaces the index: a Lazy hydrate response from an RPC begun earlier is stale and dropped. */
  indexGeneration: number;
  /** Set when the registration is released (restart / loss): RPCs begun on it must not report into the index anymore. */
  closed: boolean;
  /** child session id → announcing parent, so child work parents under the root ancestor's prompt span. */
  readonly subagentParents: Map<string, string>;
};

export class BackendNotConnected extends Schema.TaggedError<BackendNotConnected>()('BackendNotConnected', {
  launchTarget: Schema.String,
}) {}

const backendConnections = new Map<AgentLaunchTarget, BackendConnection>();

/**
 * Make `launchTarget`'s session RPCs reach `connection` for the lifetime of the current Scope. On scope close, if this
 * is still the current registration: session RPCs for `launchTarget` fail `BackendNotConnected`, its prompt spans and
 * subagent links are gone, then `reports.onConnectionLost()` runs exactly once. A registration superseded by a later
 * one is released silently. At most one live registration per launch target is expected (`BackendLifecycle`).
 */
export const registerBackendConnection = (
  launchTarget: AgentLaunchTarget,
  connection: ConnectionHandles,
  reports: BackendConnectionReports,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const record: BackendConnection = {
        additionalDirectories: false,
        agent: connection.agent,
        mcp: reports.mcp,
        mcpHttp: false,
        notify: connection.notify,
        onConfigIndexEvent: reports.onConfigIndexEvent,
        promptTurns: new Map(),
        indexGeneration: 0,
        closed: false,
        sessionArchive: connection.sessionArchive,
        sessionFork: connection.sessionFork,
        sessionRename: connection.sessionRename,
        sessionRewind: connection.sessionRewind,
        sessionSteering: connection.sessionSteering,
        sessionUnarchive: connection.sessionUnarchive,
        subagentParents: new Map(),
        systemPrompt: false,
        rewind: false,
      };
      backendConnections.set(launchTarget, record);
      return record;
    }),
    record =>
      Effect.suspend(() => {
        record.closed = true;
        if (backendConnections.get(launchTarget) !== record) {
          return Effect.void;
        }
        backendConnections.delete(launchTarget);
        reports.onConnectionLost();
        const turns = [...record.promptTurns.values()];
        record.promptTurns.clear();
        // Its sessions died with the agent process: their hub credentials must stop working too.
        return Effect.andThen(
          Effect.forEach(turns, turn => closeOrphanedToolCalls(turn, undefined), { discard: true }),
          record.mcp.revokeLaunchTarget(launchTarget),
        );
      }),
  ).pipe(Effect.asVoid);

/** Record whether `launchTarget`'s Agent advertised HTTP MCP (read from its initialize result); no-op when not connected. */
export const setBackendMcpHttp = (launchTarget: AgentLaunchTarget, supported: boolean): void => {
  const connection = backendConnections.get(launchTarget);
  if (connection !== undefined) {
    connection.mcpHttp = supported;
  }
};

/** Record whether `launchTarget`'s Agent advertised `sessionCapabilities.additionalDirectories`; no-op when not connected. */
export const setBackendAdditionalDirectories = (launchTarget: AgentLaunchTarget, supported: boolean): void => {
  const connection = backendConnections.get(launchTarget);
  if (connection !== undefined) {
    connection.additionalDirectories = supported;
  }
};

/** Record whether `launchTarget`'s Agent advertised `sessionCapabilities.systemPrompt`; no-op when not connected. */
export const setBackendSystemPrompt = (launchTarget: AgentLaunchTarget, supported: boolean): void => {
  const connection = backendConnections.get(launchTarget);
  if (connection !== undefined) {
    connection.systemPrompt = supported;
  }
};

/** Record whether the Backend connection's Agent advertised AIR `sessionRewind`. */
export const setBackendRewind = (launchTarget: AgentLaunchTarget, supported: boolean): void => {
  const connection = backendConnections.get(launchTarget);
  if (connection !== undefined) connection.rewind = supported;
};

/**
 * The wire side of an intended system prompt: absent without one, refused (before any request) when blank or when the
 * Agent did not advertise support, else the standard append field. The refusal never carries the prompt.
 */
const wireSystemPrompt = (
  launchTarget: AgentLaunchTarget,
  supported: boolean,
  systemPrompt: SessionSystemPrompt | undefined,
): Effect.Effect<
  { readonly systemPrompt?: ReturnType<typeof systemPromptWire>['systemPrompt'] },
  SystemPromptRefused
> => {
  if (systemPrompt === undefined) {
    return Effect.succeed({});
  }
  const refusal = systemPromptRefusal(launchTarget, supported, systemPrompt);
  return refusal === undefined ? Effect.succeed(systemPromptWire(systemPrompt)) : Effect.fail(refusal);
};

/**
 * The wire side of the intended Additional directories: `params` carries `{ additionalDirectories }` only when the Agent
 * is capable and the list is non-empty (the key is never sent otherwise).
 */
const wireDirectories = (capable: boolean, directories: readonly string[] | undefined) => {
  const params: { readonly additionalDirectories?: string[] } =
    capable && directories !== undefined && directories.length > 0 ? { additionalDirectories: [...directories] } : {};
  return { params };
};

/** What a `session/fork`, `session/load` or `session/resume` may carry beyond the cwd. */
export type SessionDirectoriesOptions = Pick<SessionDirectories, 'additionalDirectories'>;

/** What a `session/load` or `session/resume` may carry beyond the directories: the session's own snapshot, re-sent as created. */
export type SessionReopenOptions = SessionDirectoriesOptions & {
  readonly systemPrompt?: SessionSystemPrompt;
};

/** Child ids resolve to the root ancestor's in-flight Prompt turn; a closed root turn yields undefined (short root). */
export const getPromptTurn = (launchTarget: AgentLaunchTarget, sessionId: string): PromptTurn | undefined => {
  const connection = backendConnections.get(launchTarget);
  return connection?.promptTurns.get(rootAncestor(id => connection.subagentParents.get(id), sessionId));
};

/** The span of {@link getPromptTurn}. */
export const getPromptSpan = (launchTarget: AgentLaunchTarget, sessionId: string): Tracer.AnySpan | undefined =>
  getPromptTurn(launchTarget, sessionId)?.span;

/** Record `childId`'s announcing parent on the live connection (first link wins; no-op when not connected). */
export const setSubagentParent = (launchTarget: AgentLaunchTarget, childId: string, parentId: string): void => {
  const parents = backendConnections.get(launchTarget)?.subagentParents;
  if (parents !== undefined && !parents.has(childId)) {
    parents.set(childId, parentId);
  }
};

/** Log a typed failure of an RPC. Not `tapCause`: that also fires on interruption, and a user cancel is not an error. */
const logFailure =
  (label: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.tapError(error => Effect.logError(label, error)));

const requireBackendConnection = (
  launchTarget: AgentLaunchTarget,
): Effect.Effect<BackendConnection, BackendNotConnected> => {
  const connection = backendConnections.get(launchTarget);
  if (connection === undefined) {
    return Effect.fail(new BackendNotConnected({ launchTarget }));
  }
  return Effect.succeed(connection);
};

/** Lazy hydrate report, dropped when a Rescan replaced the index after the RPC that produced it began, or its connection was released (a restart's old process). */
const reportConfigIndexEvent = (
  connection: BackendConnection,
  generation: number,
  event: Exclude<ConfigIndexEvent, { readonly _tag: 'Rescan' }>,
): void => {
  if (!connection.closed && connection.indexGeneration === generation) {
    connection.onConfigIndexEvent(event);
  }
};

/** One `session/list` page of a launch target (`cursor` omitted: the first). */
export const listSessionsPage = Effect.fn('listSessionsPage')(
  function* (launchTarget: AgentLaunchTarget, payload: ListSessionsPayload, cursor: string | undefined) {
    const { agent } = yield* requireBackendConnection(launchTarget);
    return yield* listSessionPage(agent, payload, cursor);
  },
  Effect.tap(() => Effect.logDebug('session/list ok')),
  (effect, launchTarget) => effect.pipe(logFailure('session/list failed'), annotateLaunchTargetLogs(launchTarget)),
);

const createSessionTraced = Effect.fn('createSession')(
  function* (launchTarget: AgentLaunchTarget, cwd: string, options: CreateSessionOptions) {
    const connection = yield* requireBackendConnection(launchTarget);
    const { additionalDirectories, agent, mcpHttp, systemPrompt } = connection;
    const generation = connection.indexGeneration;
    const { parentSessionId } = options;
    const directories = wireDirectories(additionalDirectories, options.additionalDirectories);
    const prompt = yield* wireSystemPrompt(launchTarget, systemPrompt, options.systemPrompt);
    yield* Effect.logInfo('Creating ACP session').pipe(Effect.annotateLogs({ cwd: Redacted.make(cwd) }));
    const mcp = yield* connection.mcp.begin(launchTarget, mcpHttp, parentSessionId);
    const result = yield* agent['session/new']({ cwd, ...directories.params, ...mcp.params, ...prompt }).pipe(
      Effect.onError(() => mcp.abandon),
    );
    if (connection.closed) {
      yield* mcp.abandon;
      return yield* new BackendNotConnected({ launchTarget });
    }
    yield* mcp.bind(result.sessionId);
    yield* Effect.logInfo('Created ACP session').pipe(
      annotateSessionLogs(launchTarget, result.sessionId, parentSessionId),
    );
    reportConfigIndexEvent(connection, generation, { _tag: 'SessionNew', response: result });
    return {
      cwd,
      directories: normalizeSessionDirectories({
        additionalDirectories: options.additionalDirectories,
        directoriesEdited: options.directoriesEdited,
        workspaceFile: options.workspaceFile,
      }),
      result,
      ...normalizeSystemPrompt(options.systemPrompt),
    };
  },
  (effect, launchTarget, _cwd, options) =>
    effect.pipe(logFailure('session/new failed'), annotateNewSessionLogs(launchTarget, options.parentSessionId)),
);

/** What a `session/new` may carry beyond the cwd. */
export type CreateSessionOptions = SessionDirectoriesOptions & {
  readonly directoriesEdited?: true;
  /** Recorded on the created Session only; never sent to the Agent. */
  readonly workspaceFile?: string;
  /** Set for a Spawned subagent session. */
  readonly parentSessionId?: string;
  /** Text appended to the Provider's system prompt; refused when the Agent did not advertise support. Absent: Provider default. */
  readonly systemPrompt?: SessionSystemPrompt;
};

/**
 * `session/new`. `additionalDirectories` are the intended list (sent only when the Agent is capable and it is non-empty);
 * the answer carries the intended directories back so the caller stamps them on the Session. The failure log runs inside the span.
 */
export const createSession = (launchTarget: AgentLaunchTarget, cwd: string, options: CreateSessionOptions = {}) =>
  createSessionTraced(launchTarget, cwd, options);

const forkSessionImpl = Effect.fn('forkSession')(
  function* (
    launchTarget: AgentLaunchTarget,
    sessionId: string,
    cwd: string,
    options: SessionDirectoriesOptions & { readonly atMessage?: ForkPoint } = {},
  ) {
    const {
      additionalDirectories: capable,
      mcp: mcpSessions,
      mcpHttp,
      sessionFork,
    } = yield* requireBackendConnection(launchTarget);
    const directories = wireDirectories(capable, options.additionalDirectories);
    yield* Effect.logInfo('Forking ACP session').pipe(Effect.annotateLogs({ cwd: Redacted.make(cwd) }));
    const mcp = yield* mcpSessions.begin(launchTarget, mcpHttp);
    const fork: AirForkMeta | undefined =
      options.atMessage === undefined
        ? undefined
        : { jetbrains: { air: { fork: { version: 1, ...options.atMessage } } } };
    const result = yield* sessionFork({
      cwd,
      ...directories.params,
      ...mcp.params,
      sessionId,
      ...(fork === undefined ? {} : { _meta: { ...mcp.params._meta, ...fork } }),
    }).pipe(Effect.onError(() => mcp.abandon));
    // Some agents answer without an id (the caller then skips the fork); the credential has no session to bind to.
    yield* (result.sessionId as string | undefined) === undefined ? mcp.abandon : mcp.bind(result.sessionId);
    yield* Effect.logInfo('Forked ACP session').pipe(
      Effect.annotateLogs({
        ...sessionAttributes(launchTarget, result.sessionId),
        ...forkSourceTelemetry(sessionId),
      }),
    );
    return result;
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('session/fork failed'), annotateSessionLogs(launchTarget, sessionId)),
);

/** Unstable `session/fork`: the whole Session, or (with `atMessage`) up to and including that agent message. */
export function forkSession(
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  cwd: string,
  options?: SessionDirectoriesOptions,
): ReturnType<typeof forkSessionImpl>;
export function forkSession(
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  cwd: string,
  options: SessionDirectoriesOptions & { readonly atMessage: ForkPoint },
): ReturnType<typeof forkSessionImpl>;
export function forkSession(
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  cwd: string,
  options: SessionDirectoriesOptions & { readonly atMessage?: ForkPoint } = {},
): ReturnType<typeof forkSessionImpl> {
  return forkSessionImpl(launchTarget, sessionId, cwd, options);
}

/** AIR `_session/rewind`: drop the Session's history from a Cursor onward (needs the advertised `sessionRewind`). */
export const rewindSession = Effect.fn('rewindSession')(
  function* (launchTarget: AgentLaunchTarget, sessionId: string, cursorId: string, canDispatch?: () => boolean) {
    const connection = yield* requireBackendConnection(launchTarget);
    if (!connection.rewind) {
      return yield* new AgentCapabilityMissing({
        capability: 'sessionRewind',
        launchTarget,
        message: `${agentLaunchTargetLabel(launchTarget)} does not support sessionRewind`,
      });
    }
    yield* Effect.logInfo('Rewinding ACP session');
    if (canDispatch?.() === false) return undefined;
    return yield* connection.sessionRewind({ sessionId, cursorId });
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('session/rewind failed'), annotateSessionLogs(launchTarget, sessionId)),
);

export const loadSession = Effect.fn('loadSession')(
  function* (launchTarget: AgentLaunchTarget, sessionId: string, cwd: string, options: SessionReopenOptions = {}) {
    const {
      additionalDirectories: capable,
      agent,
      mcp: mcpSessions,
      mcpHttp,
      systemPrompt,
    } = yield* requireBackendConnection(launchTarget);
    const directories = wireDirectories(capable, options.additionalDirectories);
    const prompt = yield* wireSystemPrompt(launchTarget, systemPrompt, options.systemPrompt);
    yield* Effect.logInfo('Loading ACP session').pipe(Effect.annotateLogs({ cwd: Redacted.make(cwd) }));
    const mcp = yield* mcpSessions.begin(launchTarget, mcpHttp);
    const result = yield* agent['session/load']({
      cwd,
      ...directories.params,
      ...mcp.params,
      ...prompt,
      sessionId,
    }).pipe(
      Effect.tap(() => mcp.bind(sessionId)),
      Effect.onError(() => mcp.abandon),
    );
    return result;
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('session/load failed'), annotateSessionLogs(launchTarget, sessionId)),
);

export const resumeSession = Effect.fn('resumeSession')(
  function* (launchTarget: AgentLaunchTarget, sessionId: string, cwd: string, options: SessionReopenOptions = {}) {
    const {
      additionalDirectories: capable,
      agent,
      mcp: mcpSessions,
      mcpHttp,
      systemPrompt,
    } = yield* requireBackendConnection(launchTarget);
    const directories = wireDirectories(capable, options.additionalDirectories);
    const prompt = yield* wireSystemPrompt(launchTarget, systemPrompt, options.systemPrompt);
    yield* Effect.logInfo('Resuming ACP session').pipe(Effect.annotateLogs({ cwd: Redacted.make(cwd) }));
    const mcp = yield* mcpSessions.begin(launchTarget, mcpHttp);
    const result = yield* agent['session/resume']({
      cwd,
      ...directories.params,
      ...mcp.params,
      ...prompt,
      sessionId,
    }).pipe(
      Effect.tap(() => mcp.bind(sessionId)),
      Effect.onError(() => mcp.abandon),
    );
    return result;
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('session/resume failed'), annotateSessionLogs(launchTarget, sessionId)),
);

export const closeSession = Effect.fn('closeSession')(
  function* (launchTarget: AgentLaunchTarget, sessionId: string) {
    const { agent, mcp } = yield* requireBackendConnection(launchTarget);
    yield* Effect.logInfo('Closing ACP session');
    yield* mcp.revokeSession(launchTarget, sessionId);
    yield* agent['session/close']({ sessionId });
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('session/close failed'), annotateSessionLogs(launchTarget, sessionId)),
);

export const archiveSession = Effect.fn('archiveSession')(
  function* (launchTarget: AgentLaunchTarget, sessionId: string) {
    const { sessionArchive } = yield* requireBackendConnection(launchTarget);
    yield* Effect.logInfo('Archiving ACP session');
    yield* sessionArchive({ sessionId });
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('_session/archive failed'), annotateSessionLogs(launchTarget, sessionId)),
);

export const unarchiveSession = Effect.fn('unarchiveSession')(
  function* (launchTarget: AgentLaunchTarget, sessionId: string) {
    const { sessionUnarchive } = yield* requireBackendConnection(launchTarget);
    yield* Effect.logInfo('Unarchiving ACP session');
    yield* sessionUnarchive({ sessionId });
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('_session/unarchive failed'), annotateSessionLogs(launchTarget, sessionId)),
);

export const renameSession = Effect.fn('renameSession')(
  function* (launchTarget: AgentLaunchTarget, sessionId: string, title: string) {
    const { sessionRename } = yield* requireBackendConnection(launchTarget);
    yield* Effect.logInfo('Renaming ACP session');
    yield* sessionRename({ sessionId, title });
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('_session/rename failed'), annotateSessionLogs(launchTarget, sessionId)),
);

export const deleteSession = Effect.fn('deleteSession')(
  function* (launchTarget: AgentLaunchTarget, sessionId: string) {
    const { agent, mcp } = yield* requireBackendConnection(launchTarget);
    yield* Effect.logInfo('Deleting ACP session');
    yield* mcp.revokeSession(launchTarget, sessionId);
    yield* agent['session/delete']({ sessionId });
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('session/delete failed'), annotateSessionLogs(launchTarget, sessionId)),
);

/** Warn while a turn is silent too long or ignores a cancel: a hung turn never ends its span, so this is its only trace. */
const checkPromptTurn = Effect.fnUntraced(function* (turn: PromptTurn) {
  for (const alarm of takeDueTurnAlarms(turn, yield* Clock.currentTimeMillis)) {
    yield* alarm._tag === 'Silent'
      ? Effect.logWarning('Prompt turn silent').pipe(
          Effect.annotateLogs({ open_tool_calls: alarm.openToolCalls, silent_ms: alarm.silentMs }),
        )
      : Effect.logWarning('Prompt turn unresolved after session/cancel').pipe(
          Effect.annotateLogs({ since_cancel_ms: alarm.sinceCancelMs }),
        );
  }
});

const watchPromptTurn = (turn: PromptTurn) =>
  checkPromptTurn(turn).pipe(Effect.repeat(Schedule.spaced('5 seconds')), Effect.withParentSpan(turn.span));

/** Record the turn's tally and stop reason on its span, close orphaned tool calls, and forget the turn. */
const endPromptTurn = Effect.fnUntraced(function* (
  promptTurns: Map<string, PromptTurn>,
  sessionId: string,
  turn: PromptTurn,
  span: Tracer.Span,
  exit: Exit.Exit<{ readonly stopReason: StopReason; readonly usage?: unknown }, unknown>,
) {
  if (promptTurns.get(sessionId) === turn) {
    promptTurns.delete(sessionId);
  }
  const attributes = {
    ...promptTurnSummary(turn, yield* Clock.currentTimeMillis),
    ...(Exit.isSuccess(exit) ? promptResponseTelemetry(exit.value) : {}),
  };
  for (const [key, value] of Object.entries(attributes)) {
    span.attribute(key, value);
  }
  yield* closeOrphanedToolCalls(turn, Exit.isSuccess(exit) ? exit.value.stopReason : undefined);
});

export const sendPrompt = Effect.fn('sendPrompt')(
  function* (
    launchTarget: AgentLaunchTarget,
    sessionId: string,
    prompt: readonly ContentBlock[],
    dispatch?: {
      readonly canDispatch: () => boolean;
      readonly onDispatched: Effect.Effect<void> | undefined;
    },
  ) {
    const { agent, promptTurns } = yield* requireBackendConnection(launchTarget);
    yield* Effect.annotateCurrentSpan(sessionAttributes(launchTarget, sessionId));
    const span = yield* Effect.currentSpan;
    const turn = makePromptTurn(span, yield* Clock.currentTimeMillis);
    const textChars = prompt.reduce((sum, block) => sum + (block.type === 'text' ? block.text.length : 0), 0);
    yield* Effect.logDebug('session/prompt').pipe(
      Effect.annotateLogs({ blocks: prompt.length, text_chars: textChars }),
    );
    yield* Effect.forkScoped(watchPromptTurn(turn));
    // Acceptance can precede dispatch by a configuration write or local image preparation.
    if (dispatch?.canDispatch() === false) return { _meta: undefined, stopReason: 'cancelled' as const };
    if (dispatch?.onDispatched !== undefined) {
      yield* Effect.uninterruptible(dispatch.onDispatched);
      if (!dispatch.canDispatch()) return { _meta: undefined, stopReason: 'cancelled' as const };
    }
    promptTurns.set(sessionId, turn);
    return yield* agent['session/prompt']({
      prompt: [...prompt],
      sessionId,
    }).pipe(Effect.onExit(exit => endPromptTurn(promptTurns, sessionId, turn, span, exit)));
  },
  Effect.scoped,
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('session/prompt failed'), annotateSessionLogs(launchTarget, sessionId)),
);

/**
 * `_session/steering`: inject `prompt` into the in-flight turn. Always opts into `promptRequired` so an idle
 * Agent never starts a detached turn; caller falls back to `session/prompt` on that outcome.
 */
export const steerSession = Effect.fn('steerSession')(
  function* (launchTarget: AgentLaunchTarget, sessionId: string, prompt: readonly ContentBlock[]) {
    const { sessionSteering } = yield* requireBackendConnection(launchTarget);
    yield* Effect.annotateCurrentSpan(sessionAttributes(launchTarget, sessionId));
    yield* Effect.logDebug('_session/steering').pipe(Effect.annotateLogs({ blocks: prompt.length }));
    return yield* sessionSteering({
      _meta: { steering: { idleBehavior: 'promptRequired' } },
      prompt: [...prompt],
      sessionId,
    });
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('_session/steering failed'), annotateSessionLogs(launchTarget, sessionId)),
);

/** ACP Client→Agent notification (no JSON-RPC id). Must use transport.notify, not RpcClient. */
export const cancelSession = Effect.fn('cancelSession')(
  function* (launchTarget: AgentLaunchTarget, sessionId: string) {
    const { notify, promptTurns } = yield* requireBackendConnection(launchTarget);
    yield* Effect.annotateCurrentSpan(sessionAttributes(launchTarget, sessionId));
    yield* Effect.logDebug('session/cancel');
    const turn = promptTurns.get(sessionId);
    if (turn !== undefined) {
      recordCancelRequested(turn, yield* Clock.currentTimeMillis);
    }
    yield* notify('session/cancel', { sessionId });
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('session/cancel failed'), annotateSessionLogs(launchTarget, sessionId)),
);

export const setConfigOption = Effect.fn('setConfigOption')(
  function* (
    launchTarget: AgentLaunchTarget,
    sessionId: string,
    configId: string,
    optionValue:
      | { readonly type: 'boolean'; readonly value: boolean }
      | { readonly type: 'select'; readonly value: string },
  ) {
    const connection = yield* requireBackendConnection(launchTarget);
    const { agent } = connection;
    const generation = connection.indexGeneration;
    yield* Effect.logDebug('session/set_config_option').pipe(Effect.annotateLogs({ option_type: optionValue.type }));
    const call =
      optionValue.type === 'boolean'
        ? agent['session/set_config_option']({ configId, sessionId, type: 'boolean', value: optionValue.value })
        : agent['session/set_config_option']({ configId, sessionId, value: optionValue.value });
    if (configId !== 'model' || optionValue.type !== 'select') {
      return yield* call;
    }
    // Lazy hydrate: a model pick's response is that model's full row; an agent-refused pick marks it unavailable.
    return yield* call.pipe(
      Effect.tap(response =>
        Effect.sync(() => {
          reportConfigIndexEvent(connection, generation, { _tag: 'ModelPicked', modelId: optionValue.value, response });
        }),
      ),
      Effect.tapError(error =>
        Effect.sync(() => {
          if (!isTransportFailure(error)) {
            reportConfigIndexEvent(connection, generation, { _tag: 'ModelPickFailed', modelId: optionValue.value });
          }
        }),
      ),
    );
  },
  (effect, launchTarget, sessionId) =>
    effect.pipe(logFailure('session/set_config_option failed'), annotateSessionLogs(launchTarget, sessionId)),
);

/**
 * Rescan models, step 1: run `probe` (a Full probe against a freshly launched provider process, see `rescanProbe`) and
 * return its Config option index without publishing it. Requires a live Backend connection, which stays untouched. A
 * failed probe changes nothing; a result for a connection that was replaced or lost meanwhile is dropped
 * (`BackendNotConnected`).
 */
export const probeConfigOptionIndex = Effect.fn('probeConfigOptionIndex')(
  function* <E, R>(launchTarget: AgentLaunchTarget, probe: Effect.Effect<ConfigOptionIndex, E, R>) {
    const connection = yield* requireBackendConnection(launchTarget);
    const index = yield* probe;
    if (backendConnections.get(launchTarget) !== connection) {
      return yield* new BackendNotConnected({ launchTarget });
    }
    return index;
  },
  (effect, launchTarget) => effect.pipe(logFailure('Rescan models failed'), annotateLaunchTargetLogs(launchTarget)),
);

/**
 * Rescan models, step 2: replace `launchTarget`'s Config option index (stale rows and Unavailable marks are dropped;
 * Lazy hydrate refills later) through its CURRENT connection. Bumps that connection's index generation, so Lazy hydrate
 * responses from RPCs begun earlier cannot overwrite it; connections released earlier already report nothing.
 */
export const publishRescannedIndex = Effect.fn('publishRescannedIndex')(function* (
  launchTarget: AgentLaunchTarget,
  index: ConfigOptionIndex,
) {
  const connection = yield* requireBackendConnection(launchTarget);
  connection.indexGeneration += 1;
  connection.onConfigIndexEvent({ _tag: 'Rescan', index });
});
