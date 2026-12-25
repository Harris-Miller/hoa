/**
 * Backend harness lifecycle: spawn, connect, bootstrap retry.
 * Live agent handles are registered with sessionRpc for the attempt's scope; every attempt ends with Connection lost.
 * Inbound session/update is forwarded whole; Session update apply owns demux.
 */
import { connectAcpAgent, TransportError } from '@lib/effect-acp';
import type {
  CreateElicitationRequestBody,
  CreateElicitationResponseBody,
  RequestPermissionRequest,
  RequestPermissionResponse,
} from '@lib/effect-acp';
import { Cause, Clock, Effect, Exit } from 'effect';

import {
  ACP_LAUNCH_TARGET,
  CODE_NAMESPACE,
  FAILURE_REASON,
  FAILURE_TAG,
  PROCESS_PID,
  RETRY_ATTEMPT,
  RETRY_MAX_ATTEMPTS,
} from '../telemetryKeys.ts';
import { makeAcpLaunchCommand } from './acpLaunchCommand.ts';
import type { AcpBootstrapPhase } from './acpSessionBootstrap.ts';
import { agentCapabilitiesFrom, clientCapabilitiesFor, supportsMcpHttp } from './agentCapabilities.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { classifyBootstrapFailure } from './bootstrapFailure.ts';
import { makeClientHandlers } from './clientHandlers.ts';
import type { ConfigOptionIndex } from './configProbe.ts';
import { runAuthProbe, runConfigProbe, runFullConfigProbe } from './configProbe.ts';
import type { MissingLaunchPrerequisite } from './findExecutableOnPath.ts';
import type { HarnessFailure } from './harnessFailure.ts';
import type { BackendConnectionReports } from './sessionRpc.ts';
import {
  registerBackendConnection,
  setBackendAdditionalDirectories,
  setBackendMcpHttp,
  setBackendRewind,
  setBackendSystemPrompt,
} from './sessionRpc.ts';
import type { VendorNotAuthenticated } from './vendorCliAuth.ts';

export type RpcWireEntry = {
  readonly direction: 'in' | 'out';
  readonly id: string;
  readonly message: unknown;
  readonly receivedAt: number;
};

export type BackendHarnessCallbacks = BackendConnectionReports & {
  readonly hasConfigOptionIndex: () => boolean;
  readonly onConfigOptionIndexPublish: (index: ConfigOptionIndex) => void;
  readonly onElicitationCreate: (
    sessionId: string,
    request: CreateElicitationRequestBody,
    resolve: (response: CreateElicitationResponseBody) => void,
  ) => void;
  readonly onInitializeResult: (result: unknown) => void;
  readonly onPermissionRequest: (
    sessionId: string,
    request: RequestPermissionRequest,
    resolve: (response: RequestPermissionResponse) => void,
  ) => void;
  readonly onPhase: (phase: AcpBootstrapPhase, failure?: HarnessFailure) => void;
  readonly onRpcMessage: (direction: RpcWireEntry['direction'], message: unknown) => void;
  readonly onSessionUpdate: (sessionId: string, update: unknown) => void;
};

const MAX_CONNECT_ATTEMPTS = 3;
const STABLE_CONNECTION_MS = 30_000;

/** A hung CLI (auth prompt, wedged startup) must not leave a Rescan running, or its process alive, forever. */
const RESCAN_PROBE_TIMEOUT = '2 minutes';

/**
 * Rescan models' probe: a separate, short-lived provider process (so an updated CLI or runtime is picked up: the launch
 * command is re-resolved here) connected, initialized and fully probed, then killed when the scope closes. It is never
 * registered as the Backend connection and reports no phase, so the live process and its sessions are untouched. Its
 * Client handlers refuse every request: a probe session never prompts.
 */
export const probeFreshConfigOptionIndex = Effect.fn('probeFreshConfigOptionIndex')(
  function* (launchTarget: AgentLaunchTarget) {
    const command = yield* makeAcpLaunchCommand(launchTarget);
    const { agent } = yield* connectAcpAgent(
      command,
      makeClientHandlers(
        launchTarget,
        () => undefined,
        (_sessionId, _request, resolve) => {
          resolve({ action: 'cancel' });
        },
        (_sessionId, _request, resolve) => {
          resolve({ outcome: { outcome: 'cancelled' } });
        },
      ),
    );
    yield* agent.initialize({ clientCapabilities: clientCapabilitiesFor(launchTarget), protocolVersion: 1 });
    return yield* runFullConfigProbe(agent);
  },
  Effect.scoped,
  Effect.timeout(RESCAN_PROBE_TIMEOUT),
  (effect, launchTarget) =>
    effect.pipe(Effect.annotateLogs({ [ACP_LAUNCH_TARGET]: launchTarget, [CODE_NAMESPACE]: 'backendHarness' })),
);

/** Connect + initialize + Config probe when the index cache is missing (`usable`), then `ready`. A warm Antigravity bootstrap verifies sign-in before reporting the connection usable. */
const bootstrapOnce = Effect.fn('bootstrapOnce', { root: true })(
  function* (launchTarget: AgentLaunchTarget, handlers: BackendHarnessCallbacks) {
    yield* Effect.annotateCurrentSpan({ [ACP_LAUNCH_TARGET]: launchTarget });
    yield* Effect.logInfo('ACP harness connecting');
    handlers.onPhase('connecting');

    const command = yield* makeAcpLaunchCommand(launchTarget);
    const connection = yield* connectAcpAgent(
      command,
      makeClientHandlers(
        launchTarget,
        handlers.onSessionUpdate,
        handlers.onElicitationCreate,
        handlers.onPermissionRequest,
      ),
      {
        wireTap: {
          onMessage: handlers.onRpcMessage,
        },
      },
    );

    const { agent } = connection;
    // Released with this attempt's scope (Stop, retry, retries exhausted): Connection lost.
    yield* registerBackendConnection(launchTarget, connection, handlers);
    yield* Effect.logInfo('ACP harness connected').pipe(Effect.annotateLogs({ [PROCESS_PID]: connection.handle.pid }));

    const initializeResult = yield* agent.initialize({
      clientCapabilities: clientCapabilitiesFor(launchTarget),
      protocolVersion: 1,
    });
    const capabilities = agentCapabilitiesFrom(launchTarget, initializeResult);
    setBackendMcpHttp(launchTarget, supportsMcpHttp(initializeResult));
    setBackendAdditionalDirectories(launchTarget, capabilities.sessionAdditionalDirectories);
    setBackendSystemPrompt(launchTarget, capabilities.sessionSystemPrompt);
    setBackendRewind(launchTarget, capabilities.sessionRewind);
    handlers.onInitializeResult(initializeResult);
    handlers.onPhase('initialized');
    yield* Effect.logInfo('ACP harness initialized');

    // Cold cache only: one probe session seeds the index; later rows arrive by Lazy hydrate.
    if (!handlers.hasConfigOptionIndex()) {
      const probed = yield* runConfigProbe(agent);
      // A Rescan may have published a fuller index while this probe ran: never replace it with the default row only.
      if (!handlers.hasConfigOptionIndex()) {
        handlers.onConfigOptionIndexPublish(probed);
      }
    } else if (launchTarget === 'antigravity-acp') {
      // `agy` initializes unsigned; only session methods answer `auth_required`. A warm cache must not hide that.
      // Prefer one read-only `session/list`; fall back to a discarded probe session (auth only, cache untouched) without it.
      yield* capabilities.sessionList ? agent['session/list']({}) : runAuthProbe(agent);
    }

    handlers.onPhase('usable');
    yield* Effect.logInfo('ACP harness usable');

    handlers.onPhase('ready');
    yield* Effect.logInfo('ACP harness ready');
    return connection.handle.exitCode;
  },
  (effect, launchTarget) =>
    effect.pipe(Effect.annotateLogs({ [ACP_LAUNCH_TARGET]: launchTarget, [CODE_NAMESPACE]: 'backendHarness' })),
);

/**
 * Spawns an ACP agent, bootstraps a session, and watches for process exit. Retries up to 3 times on failure.
 * Process lifetime is owned by `BackendLifecycle`; interruption kills the process tree and awaits exit.
 */
export const runBackendHarness = Effect.fnUntraced(
  function* (launchTarget: AgentLaunchTarget, handlers: BackendHarnessCallbacks) {
    let consecutiveFailures = 0;
    yield* Effect.logInfo('ACP harness started');

    // Runs until interrupted: `BackendLifecycle.stop` interrupts this fiber and awaits the scope finalizers.
    while (true) {
      let wasStable = false;
      const exit = yield* Effect.exit(
        Effect.gen(function* () {
          const awaitExit = yield* bootstrapOnce(launchTarget, handlers);
          const readyAt = yield* Clock.currentTimeMillis;
          const exitCode = yield* awaitExit.pipe(
            Effect.onExit(() =>
              Effect.gen(function* () {
                const exitedAt = yield* Clock.currentTimeMillis;
                wasStable = exitedAt - readyAt >= STABLE_CONNECTION_MS;
              }),
            ),
          );
          return yield* TransportError.make({ message: `ACP child process exited with code ${String(exitCode)}` });
        }).pipe(
          Effect.scoped,
          Effect.catchTag('MissingLaunchPrerequisite', (error: MissingLaunchPrerequisite) =>
            Effect.gen(function* () {
              yield* Effect.logError('ACP harness missing launch prerequisite').pipe(
                Effect.annotateLogs({ [FAILURE_REASON]: error._tag }),
              );
              handlers.onPhase('error', { _tag: 'Failed', message: error.message });
            }),
          ),
          Effect.catchTag('VendorNotAuthenticated', (error: VendorNotAuthenticated) =>
            Effect.gen(function* () {
              yield* Effect.logError('ACP harness vendor CLI not authenticated').pipe(
                Effect.annotateLogs({ [FAILURE_REASON]: error._tag }),
              );
              handlers.onPhase('error', { _tag: 'NotSignedIn', message: error.message });
            }),
          ),
        ),
      );
      if (Exit.isSuccess(exit)) {
        // MissingLaunchPrerequisite and VendorNotAuthenticated are terminal until Restart.
        return;
      }

      // A clean `BackendLifecycle.stop` interrupts this fiber; that is not a failure to publish.
      if (Cause.hasInterruptsOnly(exit.cause)) {
        return;
      }
      const failure = classifyBootstrapFailure(launchTarget, exit.cause);
      // `failure.message` can quote the Agent's error text; the cause carries it redacted.
      yield* Effect.logError('ACP harness bootstrap failed', exit.cause).pipe(
        Effect.annotateLogs({ [FAILURE_TAG]: failure._tag }),
      );
      handlers.onPhase('error', failure);
      if (failure._tag === 'NotSignedIn') {
        return;
      }
      consecutiveFailures = wasStable ? 1 : consecutiveFailures + 1;
      if (consecutiveFailures >= MAX_CONNECT_ATTEMPTS) {
        yield* Effect.logFatal('ACP harness exhausted connect retries').pipe(
          Effect.annotateLogs({ [RETRY_ATTEMPT]: consecutiveFailures }),
        );
        return;
      }

      yield* Effect.logWarning('ACP harness retrying connect').pipe(
        Effect.annotateLogs({ [RETRY_ATTEMPT]: consecutiveFailures, [RETRY_MAX_ATTEMPTS]: MAX_CONNECT_ATTEMPTS }),
      );
      yield* Effect.sleep('1 second');
    }
  },
  Effect.scoped,
  (effect, launchTarget) =>
    effect.pipe(Effect.annotateLogs({ [ACP_LAUNCH_TARGET]: launchTarget, [CODE_NAMESPACE]: 'backendHarness' })),
);
