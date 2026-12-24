import type { HostServices } from '@lib/context-services';
import {
  mergeCommandCatalog,
  readCommandCatalogCache,
  writeCommandCatalogCache,
  writeConfigOptionIndexCache,
} from '@lib/hoa-home';
import { Effect, Option, Semaphore } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

/**
 * Harness event fold: the one consumer of what a Backend harness reports for its launch target (including its Backend
 * connection's Lazy-hydrate events and Connection lost). Folds each report into the latest Backend harness snapshot
 * (atomically) and carries out its consequences — a Subagent session's parent recorded for
 * turn-correlated tracing, Attention events, the `usable` Bind, pin reconcile, Config option index publish, and on
 * Connection lost: pending interactions cancelled and the Virtual session unbound. Consequences run fire-and-forget
 * through `runFork` and never fail the fold. Streamed agent text is coalesced per short window before it reaches the
 * snapshot; every other write publishes it first, so the transcript order is the order of arrival.
 */
import type { BackendHarnessSnapshot } from './acpSessionBootstrap.ts';
import { toLaunchTarget } from './agentLaunchTarget.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { commandCatalogAtom, configOptionIndexAtom } from './backendAtoms.ts';
import type { BackendHarnessCallbacks } from './backendHarness.ts';
import { mergeConfigOptionIndex } from './configOptionIndexHydrate.ts';
import { newlyAdvertisedModelIds } from './configOptionIndexUi.ts';
import type { ConfigOptionIndex } from './configProbe.ts';
import { configOptionIndexIsNonempty } from './configProbe.ts';
import { bufferTextChunk } from './harnessChunkBuffer.ts';
import { applyLiveSessionUpdates } from './harnessLiveUpdate.ts';
import { modifyHarnessSnapshot, updateHarnessSnapshot } from './harnessSnapshot.ts';
import {
  applyBootstrapPhase,
  applyInitializeResult,
  raiseElicitation,
  raisePermission,
  reconcileConnectionLost,
} from './harnessStateTransitions.ts';
import type { McpSessions } from './mcpSessions.ts';
import { pendingElicitation, pendingPermission } from './pendingInteractions.ts';
import { appendRpcWireEntry } from './rpcWireLog.ts';
import { redactRpcWireMessage } from './rpcWireRedact.ts';
import { annotateLaunchTargetLogs } from './sessionTelemetry.ts';
import { parseAvailableCommands } from './sessionUpdateReducer.ts';

export type HarnessEventFold = BackendHarnessCallbacks;

/** The window-owned consequences of a report; each runs where the fold reaches it, in the same order. */
export type HarnessEventFoldHooks = {
  readonly mcp: McpSessions;
  /** The Config option index was published. */
  readonly onConfigOptionIndexPublished: (index: ConfigOptionIndex) => void;
  /** After the snapshot reconcile, synchronously: an unbind here invalidates an in-flight Bind. */
  readonly onConnectionLost: () => void;
  /** Models a Lazy hydrate advertised for the first time. */
  readonly onModelsAdded: (modelIds: ReturnType<typeof newlyAdvertisedModelIds>) => void;
  readonly onPending: (
    snapshot: BackendHarnessSnapshot,
    sessionId: string,
    kind: 'elicitation' | 'permission',
  ) => Effect.Effect<unknown, never, HostServices>;
  /** The Backend harness became usable. */
  readonly onUsable: () => Effect.Effect<void, unknown, HostServices>;
};

export const makeHarnessEventFold = ({
  hooks,
  launchTarget,
  registry,
  runFork,
}: {
  readonly hooks: HarnessEventFoldHooks;
  readonly launchTarget: AgentLaunchTarget;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly runFork: (effect: Effect.Effect<unknown, never, HostServices>) => void;
}): HarnessEventFold => {
  const update = (transition: (current: BackendHarnessSnapshot) => BackendHarnessSnapshot) => {
    updateHarnessSnapshot(registry, launchTarget, transition);
  };

  const publishConfigOptionIndex = (index: ConfigOptionIndex) => {
    registry.set(configOptionIndexAtom(launchTarget), index);
    hooks.onConfigOptionIndexPublished(index);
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
    kind: 'elicitation' | 'permission',
    raise: (current: BackendHarnessSnapshot) => BackendHarnessSnapshot,
  ) => {
    const next = modifyHarnessSnapshot(registry, launchTarget, current => {
      const raised = raise(current);
      return [raised, raised];
    });
    runFork(hooks.onPending(next, sessionId, kind));
  };

  return {
    mcp: hooks.mcp,
    hasConfigOptionIndex: () => configOptionIndexIsNonempty(registry.get(configOptionIndexAtom(launchTarget))),
    onConfigIndexEvent: event => {
      const previous = registry.get(configOptionIndexAtom(launchTarget));
      const next = mergeConfigOptionIndex(previous, event);
      if (next !== undefined && next !== previous) {
        publishConfigOptionIndex(next);
        const added = newlyAdvertisedModelIds(previous, next);
        if (added.length > 0) {
          hooks.onModelsAdded(added);
        }
      }
    },
    onConfigOptionIndexPublish: publishConfigOptionIndex,
    onConnectionLost: () => {
      // The writer cancels the Pending interactions Connection lost drops.
      update(reconcileConnectionLost);
      hooks.onConnectionLost();
    },
    onElicitationCreate: (sessionId, request, resolve) => {
      const pending = pendingElicitation({ id: crypto.randomUUID(), request, resolve, sessionId });
      setPending(sessionId, 'elicitation', current => raiseElicitation(current, pending));
    },
    onInitializeResult: initializeResult => {
      update(current => applyInitializeResult(current, launchTarget, initializeResult));
    },
    onPermissionRequest: (sessionId, request, resolve) => {
      setPending(sessionId, 'permission', current =>
        raisePermission(current, pendingPermission({ request, resolve, sessionId })),
      );
    },
    onPhase: (phase, failure) => {
      update(current => applyBootstrapPhase(current, phase, failure));
      if (phase === 'usable') {
        runFork(
          hooks
            .onUsable()
            .pipe(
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
      applyLiveSessionUpdates(registry, launchTarget, [{ sessionId, update: sessionUpdate }]);
    },
  };
};
