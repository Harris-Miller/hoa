/**
 * Backend harness lifecycle: spawn, connect, bootstrap retry.
 * Live agent handles are registered with sessionRpc for the attempt's scope; every attempt ends with Connection lost.
 * Inbound session/update is forwarded whole; Session update apply owns demux.
 */
import { connectAcpAgent } from '@lib/effect-acp';
import type {
  CreateElicitationRequestBody,
  CreateElicitationResponseBody,
  RequestPermissionRequest,
  RequestPermissionResponse,
} from '@lib/effect-acp';
import {
  ACP_LAUNCH_TARGET,
  CODE_NAMESPACE,
  FAILURE_REASON,
  FAILURE_TAG,
  PROCESS_PID,
  RETRY_MAX_ATTEMPTS,
} from '@lib/hub/telemetryKeys';
import { Cause, Effect, Exit, Ref } from 'effect';

import { makeAcpLaunchCommand } from './acpLaunchCommand.ts';
import type { AcpBootstrapPhase } from './acpSessionBootstrap.ts';
import { agentCapabilitiesFrom, clientCapabilitiesFor, supportsMcpHttp } from './agentCapabilities.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import {
  ANTIGRAVITY_OAUTH_PERSONAL,
  ANTIGRAVITY_SIGN_IN_TIMEOUT,
  AntigravitySignInTimedOut,
  classifyBootstrapFailure,
  consumeAntigravityAuthStderr,
} from './antigravityAuth.ts';
import { makeClientHandlers } from './clientHandlers.ts';
import type { ConfigOptionIndex } from './configProbe.ts';
import { runConfigProbe, runFullConfigProbe } from './configProbe.ts';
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

export { AntigravitySignInTimedOut };

export type RpcWireEntry = {
  readonly direction: 'in' | 'out';
  readonly id: string;
  readonly message: unknown;
  readonly receivedAt: number;
};

export type BackendHarnessCallbacks = BackendConnectionReports & {
  readonly onAntigravityAuthUrl?: (url: string) => void;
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

const pendingSignInRefs = new Map<AgentLaunchTarget, Ref.Ref<boolean>>();

const getOrCreateBoolRef = (
  map: Map<AgentLaunchTarget, Ref.Ref<boolean>>,
  launchTarget: AgentLaunchTarget,
): Ref.Ref<boolean> => {
  const existing = map.get(launchTarget);
  if (existing !== undefined) {
    return existing;
  }
  const created = Ref.makeUnsafe(false);
  map.set(launchTarget, created);
  return created;
};

/** Mark Antigravity harness to run Sign in (`authenticate`) on the next bootstrap. */
export const requestAntigravitySignIn = Effect.fn('requestAntigravitySignIn')(function* () {
  yield* Ref.set(getOrCreateBoolRef(pendingSignInRefs, 'antigravity-acp'), true);
});

const MAX_CONNECT_ATTEMPTS = 3;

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

/** Connect + initialize + optional Sign in + Config probe when the index cache is missing (`usable`), then `ready`. Session History is never listed here: `session/list` runs only from Import. */
const bootstrapOnce = Effect.fn('bootstrapOnce', { root: true })(
  function* (launchTarget: AgentLaunchTarget, handlers: BackendHarnessCallbacks, onReady: () => void) {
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

    const pendingSignIn =
      launchTarget === 'antigravity-acp' &&
      (yield* Ref.getAndSet(getOrCreateBoolRef(pendingSignInRefs, launchTarget), false));
    if (pendingSignIn) {
      handlers.onPhase('signing-in');
      yield* Effect.logInfo('ACP harness Antigravity Sign in');
      yield* Effect.forkScoped(
        consumeAntigravityAuthStderr(connection.handle.stderr, handlers.onAntigravityAuthUrl).pipe(
          Effect.catchCause(cause => Effect.logWarning('Antigravity stderr auth consumer stopped', cause)),
        ),
      );
      yield* agent.authenticate({ methodId: ANTIGRAVITY_OAUTH_PERSONAL }).pipe(
        Effect.timeoutOrElse({
          duration: ANTIGRAVITY_SIGN_IN_TIMEOUT,
          orElse: () => Effect.fail(new AntigravitySignInTimedOut({ message: 'Antigravity Sign in timed out' })),
        }),
      );
      yield* Effect.logInfo('ACP harness Antigravity Sign in complete');
    }

    // Cold cache only: one probe session seeds the index; later rows arrive by Lazy hydrate.
    if (!handlers.hasConfigOptionIndex()) {
      const probed = yield* runConfigProbe(agent);
      // A Rescan may have published a fuller index while this probe ran: never replace it with the default row only.
      if (!handlers.hasConfigOptionIndex()) {
        handlers.onConfigOptionIndexPublish(probed);
      }
    }

    handlers.onPhase('usable');
    yield* Effect.logInfo('ACP harness usable');

    handlers.onPhase('ready');
    yield* Effect.logInfo('ACP harness ready');
    onReady();
  },
  (effect, launchTarget) =>
    effect.pipe(Effect.annotateLogs({ [ACP_LAUNCH_TARGET]: launchTarget, [CODE_NAMESPACE]: 'backendHarness' })),
);

/**
 * Spawns an ACP agent, bootstraps a session, and blocks until interrupted. Retries up to 3 times on failure.
 * Process lifetime is owned by `BackendLifecycle`; interruption kills the process tree and awaits exit.
 */
export const runBackendHarness = Effect.fnUntraced(
  function* (launchTarget: AgentLaunchTarget, handlers: BackendHarnessCallbacks) {
    const consecutiveFailures = { count: 0 };
    yield* Effect.logInfo('ACP harness started');

    // Runs until interrupted: `BackendLifecycle.stop` interrupts this fiber and awaits the scope finalizers.
    while (true) {
      const exit = yield* Effect.exit(
        bootstrapOnce(launchTarget, handlers, () => {
          consecutiveFailures.count = 0;
        }).pipe(
          Effect.andThen(Effect.never),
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
        // MissingLaunchPrerequisite is terminal until Restart; Effect.never never succeeds.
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
      consecutiveFailures.count += 1;
      if (consecutiveFailures.count >= MAX_CONNECT_ATTEMPTS) {
        yield* Effect.logFatal('ACP harness exhausted connect retries').pipe(
          Effect.annotateLogs({ attempts: consecutiveFailures.count }),
        );
        return;
      }

      yield* Effect.logWarning('ACP harness retrying connect').pipe(
        Effect.annotateLogs({ attempt: consecutiveFailures.count, [RETRY_MAX_ATTEMPTS]: MAX_CONNECT_ATTEMPTS }),
      );
      yield* Effect.sleep('1 second');
    }
  },
  Effect.scoped,
  (effect, launchTarget) =>
    effect.pipe(Effect.annotateLogs({ [ACP_LAUNCH_TARGET]: launchTarget, [CODE_NAMESPACE]: 'backendHarness' })),
);
