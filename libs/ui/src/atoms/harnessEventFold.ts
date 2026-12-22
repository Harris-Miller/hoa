import type { HostServices } from '@lib/context-services';
import {
  mergeCommandCatalog,
  readCommandCatalogCache,
  writeCommandCatalogCache,
  writeConfigOptionIndexCache,
} from '@lib/hoa-home';
import { Effect, Option, Semaphore } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import type { BackendHarnessSnapshot } from '../host/acpSessionBootstrap.ts';
import { toLaunchTarget } from '../host/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import type { BackendHarnessCallbacks } from '../host/backendHarness.ts';
import { mergeConfigOptionIndex } from '../host/configOptionIndexHydrate.ts';
import { newlyAdvertisedModelIds } from '../host/configOptionIndexUi.ts';
import type { ConfigOptionIndex } from '../host/configProbe.ts';
import { configOptionIndexIsNonempty } from '../host/configProbe.ts';
import {
  applyBootstrapPhase,
  applyInitializeResult,
  applyLiveSessionUpdate,
  raiseElicitation,
  raisePermission,
  reconcileConnectionLost,
  setAntigravityAuthUrl,
} from '../host/harnessStateTransitions.ts';
import { withNewModelsFirst } from '../host/modelPickerPrefs.ts';
import type { ModelPickerPrefs } from '../host/modelPickerPrefs.ts';
import type { AttentionEvent } from '../host/notifyAttention.ts';
import { notifySessionAttention } from '../host/notifyAttention.ts';
import { pendingElicitation, pendingPermission } from '../host/pendingInteractions.ts';
import { redactRpcWireMessage } from '../host/rpcWireRedact.ts';
import { setSubagentParent } from '../host/sessionRpc.ts';
/**
 * Harness event fold: the one consumer of what a Backend harness reports for its launch target (including its Backend
 * connection's Lazy-hydrate events and Connection lost). Folds each report into the latest Backend harness snapshot
 * (atomically) and carries out its consequences — a Subagent session's parent recorded for
 * turn-correlated tracing, Attention events, the `usable` Bind, pin reconcile, Config option index publish, and on
 * Connection lost: pending interactions cancelled and the Virtual session unbound. Consequences run fire-and-forget
 * through `runFork` and never fail the fold. Streamed agent text is coalesced per short window before it reaches the
 * snapshot; every other write publishes it first, so the transcript order is the order of arrival.
 */
import { annotateLaunchTargetLogs } from '../host/sessionTelemetry.ts';
import { parseAvailableCommands } from '../host/sessionUpdateReducer.ts';
import { backendHarnessSnapshotAtom, commandCatalogAtom, configOptionIndexAtom } from './backendState.atoms.ts';
import { bufferTextChunk } from './harnessChunkBuffer.ts';
import { modifyHarnessSnapshot, updateHarnessSnapshot } from './harnessSnapshot.ts';
import { appendRpcWireEntry } from './rpcWireLog.ts';
import { onLaunchTargetConnectionLost, spawnedMirrorOf } from './spawnedSubagent/index.ts';
import { currentUserSettings, modelPickerPrefsOf } from './userSettings/userSettingsDocument.atoms.ts';
import {
  bindVirtualOnUsable,
  resetVirtualUnsupportedConfig,
  unbindVirtualOnConnectionLost,
} from './virtualSession.atoms.ts';

export type HarnessEventFold = BackendHarnessCallbacks;

export const makeHarnessEventFold = ({
  launchTarget,
  registry,
  runFork,
  setModelPickerPrefs,
}: {
  readonly launchTarget: AgentLaunchTarget;
  /** Writes this launch target's Hidden models + Model order (new models go on top, shown). */
  readonly setModelPickerPrefs: (prefs: ModelPickerPrefs) => void;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly runFork: (effect: Effect.Effect<unknown, never, HostServices>) => void;
}): HarnessEventFold => {
  const update = (transition: (current: BackendHarnessSnapshot) => BackendHarnessSnapshot) => {
    updateHarnessSnapshot(registry, launchTarget, transition);
  };

  const publishConfigOptionIndex = (index: ConfigOptionIndex) => {
    registry.set(configOptionIndexAtom(launchTarget), index);
    resetVirtualUnsupportedConfig(registry, launchTarget, index);
    runFork(
      writeConfigOptionIndexCache(toLaunchTarget(launchTarget), index).pipe(
        Effect.catchCause(cause =>
          Effect.logWarning('config option index persist failed', cause).pipe(annotateLaunchTargetLogs(launchTarget)),
        ),
      ),
    );
  };

  /** One catalog read-merge-write at a time, so an older fork's smaller document never lands after a newer one's. */
  const catalogPersistLock = Semaphore.makeUnsafe(1);

  const captureCommandCatalog = (sessionUpdate: unknown) => {
    if (
      typeof sessionUpdate !== 'object' ||
      sessionUpdate === null ||
      !('sessionUpdate' in sessionUpdate) ||
      sessionUpdate.sessionUpdate !== 'available_commands_update' ||
      !('availableCommands' in sessionUpdate)
    ) {
      return;
    }
    const previous = registry.get(commandCatalogAtom(launchTarget));
    const next = mergeCommandCatalog(previous, parseAvailableCommands(sessionUpdate.availableCommands));
    if (next === previous) {
      return;
    }
    registry.set(commandCatalogAtom(launchTarget), next);
    runFork(
      // Merge the file in first: an update landing before hydration must not overwrite the older cached entries.
      readCommandCatalogCache(toLaunchTarget(launchTarget)).pipe(
        Effect.map(cached => (Option.isSome(cached) ? mergeCommandCatalog(cached.value, next.commands) : next)),
        Effect.orElseSucceed(() => next),
        Effect.flatMap(merged => writeCommandCatalogCache(toLaunchTarget(launchTarget), merged)),
        catalogPersistLock.withPermits(1),
        Effect.catchCause(cause =>
          Effect.logWarning('command catalog persist failed', cause).pipe(annotateLaunchTargetLogs(launchTarget)),
        ),
      ),
    );
  };

  /** Place a pending interaction on its session or subagent child, then raise its Attention event. */
  const setPending = (
    sessionId: string,
    event: AttentionEvent,
    raise: (current: BackendHarnessSnapshot) => BackendHarnessSnapshot,
  ) => {
    const next = modifyHarnessSnapshot(registry, launchTarget, current => {
      const raised = raise(current);
      return [raised, raised];
    });
    // A Spawned subagent session is a root here, but the user knows it as a child: name it under its direct parent, read
    // from the snapshot holding its mirror (the Selected session's launch target).
    const mirrorTarget = spawnedMirrorOf(registry, { launchTarget, sessionId });
    runFork(
      mirrorTarget === undefined
        ? notifySessionAttention(currentUserSettings(registry), next, launchTarget, sessionId, event)
        : notifySessionAttention(
            currentUserSettings(registry),
            registry.get(backendHarnessSnapshotAtom(mirrorTarget)),
            mirrorTarget,
            sessionId,
            event,
          ),
    );
  };

  return {
    hasConfigOptionIndex: () => configOptionIndexIsNonempty(registry.get(configOptionIndexAtom(launchTarget))),
    onAntigravityAuthUrl: url => {
      update(current => setAntigravityAuthUrl(current, url));
    },
    onConfigIndexEvent: event => {
      const previous = registry.get(configOptionIndexAtom(launchTarget));
      const next = mergeConfigOptionIndex(previous, event);
      if (next !== undefined && next !== previous) {
        publishConfigOptionIndex(next);
        const added = newlyAdvertisedModelIds(previous, next);
        if (added.length > 0) {
          setModelPickerPrefs(
            withNewModelsFirst(modelPickerPrefsOf(currentUserSettings(registry), launchTarget), added),
          );
        }
      }
    },
    onConfigOptionIndexPublish: publishConfigOptionIndex,
    onConnectionLost: () => {
      // The writer cancels the Pending interactions Connection lost drops.
      update(reconcileConnectionLost);
      runFork(onLaunchTargetConnectionLost(registry, launchTarget));
      unbindVirtualOnConnectionLost(registry, launchTarget);
    },
    onElicitationCreate: (sessionId, request, resolve) => {
      const pending = pendingElicitation({ id: crypto.randomUUID(), request, resolve, sessionId });
      setPending(sessionId, { kind: 'elicitation' }, current => raiseElicitation(current, pending));
    },
    onInitializeResult: initializeResult => {
      update(current => applyInitializeResult(current, launchTarget, initializeResult));
    },
    onPermissionRequest: (sessionId, request, resolve) => {
      setPending(sessionId, { kind: 'permission' }, current =>
        raisePermission(current, pendingPermission({ request, resolve, sessionId })),
      );
    },
    onPhase: (phase, failure) => {
      update(current => applyBootstrapPhase(current, phase, failure));
      if (phase === 'usable') {
        runFork(
          bindVirtualOnUsable(registry, launchTarget).pipe(
            Effect.catchCause(cause =>
              Effect.logWarning('bindVirtualOnUsable failed', cause).pipe(annotateLaunchTargetLogs(launchTarget)),
            ),
          ),
        );
      }
    },
    onRpcMessage: (direction, message) => {
      appendRpcWireEntry(registry, launchTarget, {
        direction,
        id: crypto.randomUUID(),
        message: redactRpcWireMessage(message),
        receivedAt: Date.now(),
      });
    },
    onSessionUpdate: (sessionId, sessionUpdate) => {
      // Plain streamed text is held for a short window; every other update drains it first (see harnessChunkBuffer).
      if (bufferTextChunk(registry, launchTarget, sessionId, sessionUpdate)) {
        return;
      }
      captureCommandCatalog(sessionUpdate);
      const linked = modifyHarnessSnapshot(registry, launchTarget, current => {
        const applied = applyLiveSessionUpdate(current, sessionId, sessionUpdate);
        return [applied.linked, applied.snapshot];
      });
      if (linked !== undefined) {
        setSubagentParent(launchTarget, linked.childId, linked.parentId);
      }
    },
  };
};
