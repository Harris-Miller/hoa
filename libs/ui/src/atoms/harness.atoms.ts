import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { awaitBackendUsable, makeProviderLifecycle } from '@lib/orchestration/harness/providerLifecycle';
/** ACP backend harness lifecycle Atoms (mount + restart). */
import { annotateLaunchTargetLogs } from '@lib/orchestration/harness/sessionTelemetry';
import { ACP_LAUNCH_TARGET } from '@lib/orchestration/telemetryKeys';
import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';

import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { hubSessionModeAtom, runHubAction } from '../host/hubControl.ts';
import { backendDesiredStateAtom } from './backendState.atoms.ts';
import { makeHarnessEventFold } from './harnessEventFold.ts';
import { withSelectionReopened } from './sessionReactivation.ts';
import type { createUserSettingsAtoms } from './userSettings/userSettings.atoms.ts';
import { resetVirtualOnProviderStopped } from './virtualSession.atoms.ts';

export { awaitBackendUsable, BackendRestartFailed } from '@lib/orchestration/harness/providerLifecycle';

export const createHarnessAtoms = (
  runtime: HostRuntimeBag,
  {
    setModelPickerPrefsAtom,
  }: { readonly setModelPickerPrefsAtom: ReturnType<typeof createUserSettingsAtoms>['setModelPickerPrefsAtom'] },
) => {
  const { atomRuntime, hostRunFork } = runtime;

  const { backendHarnessAtom, restartBackendAwaitingUsable, startBackend, stopAndReconcile } = makeProviderLifecycle({
    hostRunFork,
    makeCallbacks: (launchTarget, registry) =>
      makeHarnessEventFold({
        launchTarget,
        registry,
        runFork: effect => {
          hostRunFork(effect);
        },
        setModelPickerPrefs: prefs => {
          registry.set(setModelPickerPrefsAtom, { launchTarget, prefs });
        },
      }),
    onStopped: resetVirtualOnProviderStopped,
  });

  /** Disable: block start, await actual exit, reconcile. No hidden process, retry or stale active snapshot. */
  const stopBackendAtomFn = atomRuntime
    .fn(
      Effect.fn('stopBackendAtomFn', { root: true })(function* (launchTarget: AgentLaunchTarget, get: Atom.FnContext) {
        if (get(hubSessionModeAtom)) {
          yield* runHubAction(get.registry, { op: 'stopProvider', input: { launchTarget } });
          return;
        }
        yield* Effect.annotateCurrentSpan({ [ACP_LAUNCH_TARGET]: launchTarget });
        yield* Effect.logWarning('Stopping ACP backend harness').pipe(annotateLaunchTargetLogs(launchTarget));
        get.set(backendDesiredStateAtom(launchTarget), 'stopped');
        yield* stopAndReconcile(launchTarget, get);
      }),
    )
    .pipe(Atom.keepAlive);

  /** Await stop, then start the backend once (re-reads `current.json` at spawn). */
  const restartBackendAtomFn = atomRuntime
    .fn(
      Effect.fn('restartBackendAtomFn', { root: true })(function* (
        launchTarget: AgentLaunchTarget,
        get: Atom.FnContext,
      ) {
        if (get(hubSessionModeAtom)) {
          yield* runHubAction(get.registry, { op: 'restartProvider', input: { launchTarget } });
          return;
        }
        yield* Effect.annotateCurrentSpan({ [ACP_LAUNCH_TARGET]: launchTarget });
        yield* Effect.logWarning('Restarting ACP backend harness').pipe(annotateLaunchTargetLogs(launchTarget));
        // The Selected Session was closed by the stop: reopen it once the Provider is usable again.
        yield* Effect.gen(function* () {
          yield* stopAndReconcile(launchTarget, get);
          startBackend(launchTarget, get);
        }).pipe(
          withSelectionReopened(
            get.registry,
            launchTarget,
            awaitBackendUsable(get.registry, launchTarget),
            () => get.registry.get(backendDesiredStateAtom(launchTarget)) !== 'stopped',
          ),
        );
      }),
    )
    .pipe(Atom.keepAlive);

  /** Start a stopped (enabled) provider once; no-op when already running. */
  const startBackendAtomFn = atomRuntime
    .fn(
      Effect.fn('startBackendAtomFn', { root: true })(function* (launchTarget: AgentLaunchTarget, get: Atom.FnContext) {
        if (get(hubSessionModeAtom)) {
          yield* runHubAction(get.registry, { op: 'startProvider', input: { launchTarget } });
          return;
        }
        yield* Effect.annotateCurrentSpan({ [ACP_LAUNCH_TARGET]: launchTarget });
        startBackend(launchTarget, get);
      }),
    )
    .pipe(Atom.keepAlive);

  return {
    backendHarnessAtom,
    restartBackendAtomFn,
    restartBackendAwaitingUsable,
    startBackend,
    startBackendAtomFn,
    stopAndReconcile,
    stopBackendAtomFn,
  };
};
