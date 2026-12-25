/** Provider lifecycle: the single owner of each launch target's Backend harness process. */
import { Duration, Effect, Schema } from 'effect';
import type { Fiber } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { isUsablePhase } from './acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { ALL_AGENT_LAUNCH_TARGETS } from './agentLaunchTarget.ts';
import { backendDesiredStateAtom } from './backendAtoms.ts';
import { runBackendHarness } from './backendHarness.ts';
import type { BackendHarnessCallbacks } from './backendHarness.ts';
import { makeBackendLifecycle } from './backendLifecycle.ts';
import { settleBufferedChunks } from './harnessChunkBuffer.ts';
import type { HarnessServices } from './harnessServices.ts';
import { backendHarnessSnapshotAtom, updateHarnessSnapshot } from './harnessSnapshot.ts';
import { reconcileConnectionLost } from './harnessStateTransitions.ts';
import { clearRpcWireLog } from './rpcWireLog.ts';
import { annotateLaunchTargetLogs } from './sessionTelemetry.ts';

/** A Provider restart that did not reach `usable` again (stopped by the user, or timed out). */
export class BackendRestartFailed extends Schema.TaggedError<BackendRestartFailed>()('BackendRestartFailed', {
  launchTarget: Schema.Literals(ALL_AGENT_LAUNCH_TARGETS),
  reason: Schema.String,
}) {}

/** Generous: a cold Provider start (spawn, initialize, Config probe) can take a while. */
const RESTART_USABLE_TIMEOUT = Duration.minutes(2);

/**
 * Resolves once the target's snapshot phase is `usable`/`ready` (its connection is registered before initialize, so
 * session RPCs work); fails when stopped or timed out. Hub commands can also return as soon as a failure is visible.
 */
export const awaitBackendUsable = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  options?: { readonly failOnError: true },
) =>
  Effect.callback<undefined, BackendRestartFailed>(resume => {
    const fail = (reason: string) => {
      resume(Effect.fail(new BackendRestartFailed({ launchTarget, reason })));
    };
    const unsubscribes: (() => void)[] = [];
    const cleanup = () => {
      unsubscribes.forEach(unsubscribe => {
        unsubscribe();
      });
    };
    const check = () => {
      const { phase } = registry.get(backendHarnessSnapshotAtom(launchTarget));
      if (registry.get(backendDesiredStateAtom(launchTarget)) === 'stopped') {
        cleanup();
        fail('stopped while restarting');
      } else if (options?.failOnError === true && phase === 'error') {
        cleanup();
        fail('Provider launch failed');
      } else if (isUsablePhase(phase)) {
        cleanup();
        resume(Effect.succeed(undefined));
      }
    };
    unsubscribes.push(
      registry.subscribe(backendHarnessSnapshotAtom(launchTarget), check),
      registry.subscribe(backendDesiredStateAtom(launchTarget), check),
    );
    check();
    return Effect.sync(cleanup);
  }).pipe(
    Effect.timeoutOrElse({
      duration: RESTART_USABLE_TIMEOUT,
      orElse: () =>
        Effect.fail(
          new BackendRestartFailed({ launchTarget, reason: 'timed out waiting for the Provider to become usable' }),
        ),
    }),
  );

export const makeProviderLifecycle = ({
  hostRunFork,
  makeCallbacks,
  onStopped,
}: {
  readonly hostRunFork: (effect: Effect.Effect<void, never, HarnessServices>) => Fiber.Fiber<void>;
  readonly makeCallbacks: (
    launchTarget: AgentLaunchTarget,
    registry: AtomRegistry.AtomRegistry,
  ) => BackendHarnessCallbacks;
  /** A Stop finished reconciling: window-owned state for that launch target can be dropped. */
  readonly onStopped: (registry: AtomRegistry.AtomRegistry, launchTarget: AgentLaunchTarget) => void;
}) => {
  /** Single owner of provider process lifetime: atoms never own it, so remount cannot duplicate a backend. */
  const lifecycle = makeBackendLifecycle<HarnessServices>(effect => hostRunFork(effect));

  const backendHarnessAtom = Atom.family((launchTarget: AgentLaunchTarget) =>
    Atom.make(get => {
      // Disabled / stopping providers never spawn from a remount or retry; only an explicit running + start does.
      if (get(backendDesiredStateAtom(launchTarget)) === 'stopped') {
        return;
      }
      const { registry } = get;
      const fold = makeCallbacks(launchTarget, registry);
      // The mount ends on a Stop, a restart or with its registry: text still held for its window is published.
      get.addFinalizer(() => {
        settleBufferedChunks(registry, launchTarget);
      });
      lifecycle.start(launchTarget, runBackendHarness(launchTarget, fold));
    }).pipe(Atom.withLabel(`backendHarness:${launchTarget}`), Atom.keepAlive),
  );

  /**
   * Stop the provider and reconcile local state. `lifecycle.stop` awaits process exit; a live connection's release
   * runs Connection lost (pending requests cancelled, sessions inactive with history and transcripts preserved,
   * Virtual unbound). The reconcile is applied once more so a Stop with no live connection (retry sleep, retries
   * exhausted, launch-prerequisite failure) still clears a Bootstrap `error`; it is idempotent. Stop alone also clears
   * the RPC wire log (Connection lost keeps it across retries; Stop is its only bound) and drops the Virtual session's
   * launch target and Config. Sessions are not reopened automatically.
   */
  const stopAndReconcile = Effect.fnUntraced(function* (
    launchTarget: AgentLaunchTarget,
    get: { readonly registry: AtomRegistry.AtomRegistry },
  ) {
    yield* lifecycle.stop(launchTarget);
    updateHarnessSnapshot(get.registry, launchTarget, reconcileConnectionLost);
    clearRpcWireLog(get.registry, launchTarget);
    onStopped(get.registry, launchTarget);
  });

  const startBackend = (
    launchTarget: AgentLaunchTarget,
    get: { readonly registry: AtomRegistry.AtomRegistry },
  ): void => {
    get.registry.set(backendDesiredStateAtom(launchTarget), 'running');
    get.registry.refresh(backendHarnessAtom(launchTarget));
  };

  /**
   * Stop then start the Provider and wait until it is `usable` again (Connection lost keeps sessions, transcripts and cwd,
   * marks them inactive). Takes the registry, not a FnContext, so it survives its caller's re-invocation. Fails when
   * the user stopped the Provider (never started again here) or it does not come back in time.
   */
  const restartBackendAwaitingUsable = Effect.fnUntraced(function* (
    launchTarget: AgentLaunchTarget,
    registry: AtomRegistry.AtomRegistry,
  ) {
    yield* Effect.logWarning('Restarting ACP backend harness (awaiting usable)').pipe(
      annotateLaunchTargetLogs(launchTarget),
    );
    yield* stopAndReconcile(launchTarget, { registry });
    if (registry.get(backendDesiredStateAtom(launchTarget)) === 'stopped') {
      return yield* new BackendRestartFailed({ launchTarget, reason: 'stopped by the user' });
    }
    startBackend(launchTarget, { registry });
    yield* awaitBackendUsable(registry, launchTarget);
  });

  return { backendHarnessAtom, restartBackendAwaitingUsable, startBackend, stopAndReconcile };
};
