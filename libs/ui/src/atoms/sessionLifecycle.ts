import type { HostServices } from '@lib/context-services';
import {
  ACP_FORK_SOURCE_SESSION_ID,
  ACP_FORKED_SESSION_ID,
  ACP_SESSION_LOAD_MODE,
  sessionAttributes,
} from '@lib/hub/telemetryKeys';
/**
 * Session lifecycle verbs: Activate, Deactivate, Delete, Fork, Archive / Unarchive, Rename, Stop tracking a Project, and
 * reactivating every Active session. Plain `(registry, input) => Effect` functions, so any caller (the AtomFns at the
 * React edge, the Idle session sweep, Workspace folders, Import) composes them with ordinary Effect concurrency: one
 * verb's run never interrupts another's.
 */
import { Duration, Effect, Exit, Redacted, Schema, Semaphore } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import {
  applySessionInfoTitle,
  defectsFromActivationFailure,
  isSessionActiveOrActivating,
  isUsablePhase,
  normalizeConfigOptions,
  resolveSessionCwd,
} from '../host/acpSessionBootstrap.ts';
import type { BackendHarnessSnapshot, NormalizedSessionInfo } from '../host/acpSessionBootstrap.ts';
import { AgentCapabilityMissing, requireAgentCapability } from '../host/agentCapabilities.ts';
import { MOUNTED_AGENT_LAUNCH_TARGETS } from '../host/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { closeOnAgent } from '../host/closeOnAgent.ts';
import {
  reachedConfigRestoreNotices,
  restoreConfigValues,
  unavailableModelReset,
} from '../host/configOptionIndexUi.ts';
import { configValuesFromOptions } from '../host/configProbe.ts';
import type { ConfigOptionIndex } from '../host/configProbe.ts';
import {
  applyLoadedConfiguration,
  beginActivation,
  dropSession,
  failActivation,
  finishActivation,
  markActivationCwdMissing,
  markSessionInactive,
  replaceSessionHistory,
  setConfigRestoreNotices,
  setSessionArchived,
  upsertIntoSnapshot,
} from '../host/harnessStateTransitions.ts';
import { awaitHubSettled } from '../host/hubConnection.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { normalizeSessionDirectories, resolveSessionDirectories } from '../host/sessionDirectories.ts';
import type { SessionDirectories } from '../host/sessionDirectories.ts';
import { historyEntryFromNew } from '../host/sessionMaterialize.ts';
import {
  archiveSession as archiveOnAgent,
  deleteSession as deleteOnAgent,
  forkSession as forkOnAgent,
  loadSession,
  probeConfigOptionIndex,
  publishRescannedIndex,
  renameSession as renameOnAgent,
  resumeSession,
  unarchiveSession as unarchiveOnAgent,
} from '../host/sessionRpc.ts';
import { sessionsInTurn, sessionsToReactivate } from '../host/sessionsToReactivate.ts';
import { normalizeSystemPrompt } from '../host/sessionSystemPrompt.ts';
import { annotateLaunchTargetLogs, annotateSessionLogs } from '../host/sessionTelemetry.ts';
import { sessionHasLiveWork } from '../host/subagent.ts';
import {
  backendDesiredStateAtom,
  backendHarnessSnapshotAtom,
  configOptionIndexAtom,
  requireLaunchTargetUsable,
  selectedAtom,
} from './backendState.atoms.ts';
import { cancelPrompt } from './chat.atoms.ts';
import { clearHandoffSource, clearHandoffSourcesOfProject } from './handoffState.atoms.ts';
import type { BackendRestartFailed } from './harness.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { removePins } from './pinnedSessions.atoms.ts';
import { projectMembershipAtom, removeProjectEverywhere } from './projects.atoms.ts';
import { reportRequestError } from './reportRequestError.ts';
import { rpcWireLogAtom } from './rpcWireLog.ts';
import { applySessionConfigValues } from './sessionConfigChange.ts';
import { endSpawnedChildren, hasLiveTurnInTree, isChildIn, subagentLinksAtom } from './spawnedSubagent/index.ts';
import { untrackSession } from './trackedSessions.ts';
import { trackSession } from './trackSession.ts';
import { modelPickerPrefsAtom } from './userSettings/userSettingsDocument.atoms.ts';
import {
  awaitVirtualSettled,
  clearSelectedIfMissing,
  discardVirtual,
  ensureVirtual,
  rebindVirtual,
  restoreVirtualAfterProviderRestart,
  select,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';
import { readWorkspaceFileState } from './workspaceFiles.atoms.ts';
import { orphanFromWorkstream } from './workstreams.atoms.ts';

type Registry = AtomRegistry.AtomRegistry;

/** Stop then start a Provider and wait until usable again; see `restartBackendAwaitingUsable`. */
export type RestartBackend = (
  launchTarget: AgentLaunchTarget,
  registry: Registry,
) => Effect.Effect<void, BackendRestartFailed>;

/** Logs a verb's failure with its Session; the verb still fails. */
export const logSessionFailure = (label: string, target: SessionTarget) =>
  Effect.tapError((error: unknown) =>
    Effect.logError(`${label} failed`, error).pipe(annotateSessionLogs(target.launchTarget, target.sessionId)),
  );

const sessionSpan = (target: SessionTarget) =>
  Effect.annotateCurrentSpan(sessionAttributes(target.launchTarget, target.sessionId));

const usableHarness = (registry: Registry, launchTarget: AgentLaunchTarget) => {
  const snapshot = registry.get(backendHarnessSnapshotAtom(launchTarget));
  return isUsablePhase(snapshot.phase) ? snapshot : undefined;
};

/** The usable Backend harness snapshot, or `undefined` after warning that `action` was skipped. */
const usableHarnessOrSkip = Effect.fnUntraced(function* (
  registry: Registry,
  launchTarget: AgentLaunchTarget,
  action: string,
) {
  const snapshot = usableHarness(registry, launchTarget);
  if (snapshot === undefined) {
    yield* Effect.logWarning(`${action} skipped; backend not usable`).pipe(annotateLaunchTargetLogs(launchTarget));
  }
  return snapshot;
});

const clearSelectionOf = Effect.fnUntraced(function* (registry: Registry, sessionId: string) {
  const selected = registry.get(selectedAtom);
  if (selected?._tag === 'Session' && selected.sessionId === sessionId) {
    yield* select(registry, undefined);
  }
});

export const updateAndClearSelection = Effect.fnUntraced(function* (
  registry: Registry,
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  update: (snapshot: BackendHarnessSnapshot) => BackendHarnessSnapshot,
) {
  // Re-read: a concurrent Bind or list may have changed the snapshot while the RPC was in flight.
  updateHarnessSnapshot(registry, launchTarget, update);
  yield* clearSelectionOf(registry, sessionId);
});

/** Whether the harness is usable and declares the AIR archive capability: the only case an archive RPC is sent. */
const canCallArchive = (registry: Registry, launchTarget: AgentLaunchTarget): boolean =>
  usableHarness(registry, launchTarget)?.agentCapabilities.sessionArchive === true;

/** Run `one` (which logs its own failure) for each target in order, continuing past failures; then fail with the first. */
const forEachTargetContinuing = Effect.fnUntraced(function* <E, R>(
  targets: readonly SessionTarget[],
  one: (target: SessionTarget) => Effect.Effect<void, E, R>,
) {
  const exits = yield* Effect.forEach(targets, target => Effect.exit(one(target)), { concurrency: 1 });
  const failed = exits.find(Exit.isFailure);
  if (failed !== undefined) {
    return yield* failed;
  }
});

/**
 * Activate's Additional directories: when the session was created from a Workspace file that still resolves, that file's
 * current folders minus the stored cwd (so edits to the file apply on resume); otherwise the stored list. Any failure to
 * read it falls back to the stored list, never blocks the activation.
 */
const currentWorkspaceDirectories = Effect.fn('currentWorkspaceDirectories')(function* (
  stored: SessionDirectories,
  cwd: string | undefined,
) {
  const { workspaceFile } = stored;
  // The user's own list (desktop ADR 0024) is not replaced by what the file holds now.
  if (workspaceFile === undefined || cwd === undefined || stored.directoriesEdited === true) {
    return stored;
  }
  const state = yield* readWorkspaceFileState(workspaceFile, false);
  if (state._tag === 'Failed') {
    return stored;
  }
  return normalizeSessionDirectories({
    additionalDirectories: state.folders.filter(folder => folder !== cwd),
    workspaceFile,
  });
});

/** How {@link reopenSession} ended; a load failure is already recorded on the Session, a capability refusal is a typed failure. */
export type ReopenResult = {
  readonly _tag: 'Activated' | 'AlreadyActive' | 'CwdMissing' | 'LoadFailed' | 'Rejected' | 'Skipped';
};

/** What a successful commit hands back: applied together with the Session turning `active`, in one snapshot write. */
export type ReopenCommit = {
  /** Joins Session History in the same write that activates the Session. */
  readonly historyEntry?: NormalizedSessionInfo;
  /** Runs uninterruptibly right after that write, so an interruption never leaves it half applied. */
  readonly continuation?: Effect.Effect<void, never, HostServices>;
};

export type ReopenOptions = {
  /** Used only when the Session has no History row (Import before its commit). */
  readonly candidate?: NormalizedSessionInfo;
  /**
   * Runs synchronously right after the load and Config restore succeeded and just before the Session turns `active`, with
   * the cwd and Additional directories the load actually used. Returning false ends the run `Rejected`, never activated.
   */
  readonly commit?: (used: { readonly cwd: string; readonly directories: SessionDirectories }) => false | ReopenCommit;
};

/**
 * The shared reopening of Activate and Import: `session/resume` when the Agent capabilities allow it and there is history,
 * else `session/load`, unarchiving first. Selects unless `keepSelection`. Never selects or tracks after the load.
 */
export const reopenSession = Effect.fnUntraced(function* (
  registry: Registry,
  arg: SessionTarget & { readonly keepSelection?: true },
  options: ReopenOptions = {},
) {
  const blocked = requireLaunchTargetUsable(atom => registry.get(atom), arg.launchTarget);
  if (blocked !== undefined) {
    return yield* blocked;
  }
  const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'activateSession');
  if (snapshot === undefined) {
    return { _tag: 'Skipped' } as const satisfies ReopenResult;
  }
  // A result that arrives after a reconnect belongs to a connection that is gone: it must not touch the new one.
  const connection = snapshot.initializeResult;
  const sameConnection = () =>
    registry.get(backendHarnessSnapshotAtom(arg.launchTarget)).initializeResult === connection;

  const existingSession = arg.sessionId in snapshot.sessions ? snapshot.sessions[arg.sessionId] : undefined;
  const hasHistory = existingSession !== undefined && existingSession.transcript.items.length > 0;
  const useResume = snapshot.agentCapabilities.sessionResume && hasHistory;
  if (
    !(existingSession !== undefined && isSessionActiveOrActivating(existingSession.status)) &&
    !useResume &&
    !snapshot.agentCapabilities.sessionLoad
  ) {
    return yield* new AgentCapabilityMissing({
      capability: 'sessionLoad',
      launchTarget: arg.launchTarget,
      message: 'This agent cannot reopen this session because it does not support loading its history.',
    });
  }
  const historyEntry = snapshot.sessionHistory.find(entry => entry.sessionId === arg.sessionId) ?? options.candidate;
  const cwd = resolveSessionCwd(existingSession?.cwd, historyEntry?.cwd);
  const storedDirectories = resolveSessionDirectories(existingSession, historyEntry);
  // The snapshot the session was created with, re-sent as is: never a later edit of any saved prompt. None: no key.
  const reopenPrompt = normalizeSystemPrompt(existingSession?.systemPrompt ?? historyEntry?.systemPrompt);
  if (historyEntry?.archived === true) {
    // Unarchive first; the agent-side call is best-effort, so a failure never blocks opening the session.
    updateHarnessSnapshot(registry, arg.launchTarget, current => setSessionArchived(current, arg.sessionId, false));
    if (snapshot.agentCapabilities.sessionArchive) {
      yield* unarchiveOnAgent(arg.launchTarget, arg.sessionId).pipe(
        Effect.catchCause(cause =>
          Effect.logWarning('session/unarchive failed', cause).pipe(annotateLaunchTargetLogs(arg.launchTarget)),
        ),
      );
    }
  }

  // A reload re-opens a session in place: whatever is Selected (even the Virtual draft) stays.
  if (arg.keepSelection !== true) {
    yield* select(registry, { _tag: 'Session', sessionId: arg.sessionId });
  }

  // Fresh session/new already materializes an active local snapshot. Re-entering via
  // session/load (empty transcript ⇒ load) breaks Codex ("no rollout found for thread id").
  if (existingSession !== undefined && isSessionActiveOrActivating(existingSession.status)) {
    yield* Effect.logInfo('activateSession skipped; already active/activating').pipe(
      annotateSessionLogs(arg.launchTarget, arg.sessionId),
    );
    return { _tag: 'AlreadyActive' } as const satisfies ReopenResult;
  }

  if (cwd === undefined) {
    yield* Effect.logError('Session activation failed; session cwd missing').pipe(
      annotateSessionLogs(arg.launchTarget, arg.sessionId),
    );
    updateHarnessSnapshot(registry, arg.launchTarget, current => markActivationCwdMissing(current, arg.sessionId));
    return { _tag: 'CwdMissing' } as const satisfies ReopenResult;
  }

  // ADR 0004 heuristic, only when the Agent capabilities permit resume (never for Cursor, ADR 0013).
  yield* Effect.logInfo('Activating session').pipe(
    Effect.annotateLogs({ cwd: Redacted.make(cwd), [ACP_SESSION_LOAD_MODE]: useResume ? 'resume' : 'load' }),
    annotateSessionLogs(arg.launchTarget, arg.sessionId),
  );

  // The Workspace file's current folders (minus the stored cwd) replace the stored list; the cwd itself never changes.
  const directories = yield* currentWorkspaceDirectories(storedDirectories, cwd);
  // The directories lookup yields: a reconnect meanwhile means this connection's session must not start on the new one.
  if (!sameConnection()) return { _tag: 'Rejected' } as const satisfies ReopenResult;
  const previousTranscript = existingSession?.transcript;
  updateHarnessSnapshot(registry, arg.launchTarget, current =>
    beginActivation(
      current,
      arg.sessionId,
      cwd,
      useResume ? 'resume' : 'load',
      directories,
      options.candidate !== undefined && !current.sessionHistory.some(entry => entry.sessionId === arg.sessionId),
    ),
  );

  const exit = yield* Effect.exit(
    useResume
      ? resumeSession(arg.launchTarget, arg.sessionId, cwd, { ...directories, ...reopenPrompt })
      : loadSession(arg.launchTarget, arg.sessionId, cwd, { ...directories, ...reopenPrompt }),
  );

  if (!sameConnection()) return { _tag: 'Rejected' } as const satisfies ReopenResult;

  if (Exit.isFailure(exit)) {
    yield* Effect.logError('Session activation failed').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
    // The RPC wire log's latest failure data, else the cause's defects.
    const defects = defectsFromActivationFailure(registry.get(rpcWireLogAtom(arg.launchTarget)), exit.cause);
    updateHarnessSnapshot(registry, arg.launchTarget, current =>
      failActivation(current, arg.sessionId, defects, previousTranscript),
    );
    return { _tag: 'LoadFailed' } as const satisfies ReopenResult;
  }

  // The loaded Session configuration first (still `activating`), then the reset folds into the latest Session.
  const loaded = normalizeConfigOptions(exit.value);
  updateHarnessSnapshot(registry, arg.launchTarget, current =>
    applyLoadedConfiguration(current, arg.sessionId, loaded),
  );
  const target = { launchTarget: arg.launchTarget, sessionId: arg.sessionId };
  const index = registry.get(configOptionIndexAtom(arg.launchTarget));
  let stoppedEarly = false;
  if (historyEntry?.configValues !== undefined) {
    const saved = historyEntry.configValues;
    const model = restoreConfigValues(
      loaded,
      Object.hasOwn(saved, 'model') ? { model: saved.model } : {},
      index?.unavailableModelIds ?? [],
    );
    const first = yield* applySessionConfigValues(registry, target, model.values);
    ({ stoppedEarly } = first);
    let current =
      registry.get(backendHarnessSnapshotAtom(arg.launchTarget)).sessions[arg.sessionId]?.configuration ?? [];
    const notices = [
      ...reachedConfigRestoreNotices(
        loaded,
        current,
        Object.hasOwn(saved, 'model') ? { model: saved.model } : {},
        index?.unavailableModelIds ?? [],
        first.failedConfigId,
      ),
    ];
    if (!stoppedEarly) {
      const beforeRest = current;
      const { model: _model, ...other } = saved;
      const rest = restoreConfigValues(beforeRest, other, index?.unavailableModelIds ?? []);
      const result = yield* applySessionConfigValues(registry, target, rest.values);
      ({ stoppedEarly } = result);
      current = registry.get(backendHarnessSnapshotAtom(arg.launchTarget)).sessions[arg.sessionId]?.configuration ?? [];
      notices.push(
        ...reachedConfigRestoreNotices(
          beforeRest,
          current,
          other,
          index?.unavailableModelIds ?? [],
          result.failedConfigId,
        ),
      );
    }
    updateHarnessSnapshot(registry, arg.launchTarget, currentSnapshot =>
      setConfigRestoreNotices(currentSnapshot, arg.sessionId, notices),
    );
  } else {
    const reset = yield* applySessionConfigValues(
      registry,
      target,
      unavailableModelReset(
        index,
        configValuesFromOptions(loaded),
        registry.get(modelPickerPrefsAtom(arg.launchTarget)),
      ),
    );
    ({ stoppedEarly } = reset);
  }
  if (stoppedEarly) {
    yield* Effect.logWarning('Session config reset failed during activation').pipe(
      annotateSessionLogs(arg.launchTarget, arg.sessionId),
    );
  }
  // No yield from the commit to the activation: what the commit checked still holds when the Session turns active.
  const commit = options.commit?.({ cwd, directories });
  if (commit === false || !sameConnection()) {
    yield* Effect.logWarning('Session activation rejected; its connection or Project changed').pipe(
      annotateSessionLogs(arg.launchTarget, arg.sessionId),
    );
    return { _tag: 'Rejected' } as const satisfies ReopenResult;
  }
  // One write: a subscriber never sees the tracked row while its Session still activates.
  yield* Effect.uninterruptible(
    Effect.sync(() => {
      updateHarnessSnapshot(registry, arg.launchTarget, current => {
        const finished = finishActivation(current, arg.sessionId);
        return commit?.historyEntry === undefined
          ? finished
          : upsertIntoSnapshot(finished, { historyEntry: commit.historyEntry });
      });
    }).pipe(Effect.andThen(commit?.continuation ?? Effect.void)),
  );
  yield* Effect.logInfo('Session activated').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
  return { _tag: 'Activated' } as const satisfies ReopenResult;
});

/**
 * Activate: open a Session on its agent (see {@link reopenSession}). Selects it unless `keepSelection`. An already active
 * or activating Session is only Selected. A load failure is recorded on the Session, never raised.
 */
export const activateSession = Effect.fn('activateSession')(function* (
  registry: Registry,
  arg: SessionTarget & { readonly keepSelection?: true },
) {
  yield* sessionSpan(arg);
  yield* reopenSession(registry, arg);
});

/**
 * Deactivate (desktop glossary): Prompt turn cancel when the Session has live work (a failed cancel never blocks the
 * close), end the Spawned subagent children it started, `session/close` on the agent (fail-closed when advertised: the
 * Session then stays active and the error is raised; best-effort otherwise), mark it `inactive`, and clear Selected when
 * it was this Session. Skipped while the backend is not usable.
 */
export const deactivateSession = Effect.fn('deactivateSession')(
  function* (registry: Registry, arg: SessionTarget) {
    yield* sessionSpan(arg);
    const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'deactivateSession');
    if (snapshot === undefined) {
      return;
    }

    const closing = snapshot.sessions[arg.sessionId];
    if (closing !== undefined && sessionHasLiveWork(snapshot, closing)) {
      yield* cancelPrompt(registry, arg).pipe(Effect.ignore);
    }

    // Children the Harness started for this session end with it (a Prompt turn cancel alone spares background ones).
    yield* endSpawnedChildren(registry, arg);

    yield* Effect.logInfo('Deactivating session').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
    yield* closeOnAgent(snapshot.agentCapabilities, arg.launchTarget, arg.sessionId);

    updateHarnessSnapshot(registry, arg.launchTarget, current => markSessionInactive(current, arg.sessionId));
    yield* clearSelectionOf(registry, arg.sessionId);
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('deactivateSession', arg)),
);

/**
 * Delete: always untracks (the row, its Tracked session record and its pin go whatever the agent-side calls do), ends
 * its Spawned subagent children, closes an open Session on the agent best-effort, then `session/delete` where
 * advertised (its failure is raised after the untrack). Without a usable backend it only untracks.
 */
export const deleteSession = Effect.fn('deleteSession')(
  function* (registry: Registry, arg: SessionTarget) {
    yield* sessionSpan(arg);
    const snapshot = registry.get(backendHarnessSnapshotAtom(arg.launchTarget));
    const usable = isUsablePhase(snapshot.phase);

    const session = arg.sessionId in snapshot.sessions ? snapshot.sessions[arg.sessionId] : undefined;
    const needsClose = session !== undefined && session.status !== 'inactive';
    const cwd = resolveSessionCwd(
      session?.cwd,
      snapshot.sessionHistory.find(entry => entry.sessionId === arg.sessionId)?.cwd,
    );

    yield* endSpawnedChildren(registry, arg);

    yield* updateAndClearSelection(registry, arg.launchTarget, arg.sessionId, current =>
      dropSession(current, arg.sessionId),
    );
    if (cwd !== undefined) {
      yield* untrackSession(arg.launchTarget, cwd, arg.sessionId);
    }
    // Its saved Handoff retry and archive offer go with it.
    clearHandoffSource(registry, arg.launchTarget, arg.sessionId);
    yield* removePins(registry, arg.launchTarget, [arg.sessionId]);
    yield* orphanFromWorkstream(registry, arg).pipe(
      Effect.catchCause(cause => Effect.logWarning('orphan deleted session failed', cause)),
    );

    if (!usable) {
      yield* Effect.logWarning('deleteSession untracked only; backend not usable').pipe(
        annotateLaunchTargetLogs(arg.launchTarget),
      );
      return;
    }

    // An active session is closed on the agent whether or not it advertises `session/delete`.
    if (needsClose) {
      yield* Effect.logInfo('Closing session before delete').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
      yield* closeOnAgent(snapshot.agentCapabilities, arg.launchTarget, arg.sessionId).pipe(Effect.ignore);
    }
    if (snapshot.agentCapabilities.sessionDelete) {
      yield* Effect.logInfo('Deleting session').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
      yield* deleteOnAgent(arg.launchTarget, arg.sessionId);
    }
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('deleteSession', arg)),
);

/**
 * Fork: `session/fork`, then treat the result like a `session/list` row (tracked, not active) and Activate it through
 * the normal path (empty local transcript ⇒ `session/load`) so the agent hydrates / replays — vendors' fork may not leave
 * the new id live the way the unstable spec implies.
 */
export const forkSession = Effect.fn('forkSession')(
  function* (registry: Registry, arg: SessionTarget & { readonly cwd: string }) {
    yield* sessionSpan(arg);
    const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'forkSession');
    if (snapshot === undefined) {
      return false;
    }
    yield* requireAgentCapability(snapshot.agentCapabilities, arg.launchTarget, 'sessionFork');

    // The fork inherits the source's Additional directories (and workspace file).
    const sourceEntry = snapshot.sessionHistory.find(entry => entry.sessionId === arg.sessionId);
    const sourceSession = arg.sessionId in snapshot.sessions ? snapshot.sessions[arg.sessionId] : undefined;
    const directories = resolveSessionDirectories(sourceSession, sourceEntry);

    const result = yield* forkOnAgent(arg.launchTarget, arg.sessionId, arg.cwd, directories).pipe(
      reportRequestError(registry, arg, 'session/fork'),
    );
    if (result === undefined) {
      return false;
    }
    const forkedSessionId = result.sessionId;
    yield* Effect.annotateCurrentSpan(ACP_FORKED_SESSION_ID, forkedSessionId);

    const createdEntry = historyEntryFromNew(result, arg.cwd, directories);
    if (createdEntry === undefined) {
      yield* Effect.logError('forkSession skipped; fork result missing sessionId').pipe(
        annotateLaunchTargetLogs(arg.launchTarget),
      );
      return false;
    }
    const historyEntry =
      sourceEntry?.title !== undefined ? { ...createdEntry, title: sourceEntry.title } : createdEntry;

    yield* trackSession(registry, arg.launchTarget, historyEntry);
    yield* activateSession(registry, { launchTarget: arg.launchTarget, sessionId: forkedSessionId });
    yield* Effect.logInfo('UI forkSession complete').pipe(
      Effect.annotateLogs({ [ACP_FORK_SOURCE_SESSION_ID]: arg.sessionId }),
      annotateSessionLogs(arg.launchTarget, forkedSessionId),
    );
    return true;
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('forkSession', arg)),
);

/**
 * Archive: flips the app-owned archived flag (and drops the row from selection), then `session/archive` where declared:
 * a failed call is raised, but the flag stays flipped. Archiving never un-imports.
 */
export const archiveSession = Effect.fn('archiveSession')(
  function* (registry: Registry, arg: SessionTarget) {
    yield* sessionSpan(arg);
    yield* Effect.logInfo('Archiving session').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
    yield* updateAndClearSelection(registry, arg.launchTarget, arg.sessionId, current =>
      setSessionArchived(current, arg.sessionId, true),
    );
    if (canCallArchive(registry, arg.launchTarget)) {
      yield* archiveOnAgent(arg.launchTarget, arg.sessionId);
    }
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('archiveSession', arg)),
);

/** Unarchive: flips the flag back, then `session/unarchive` where declared (a failure is raised; the flag stays). Never opens or selects it. */
export const unarchiveSession = Effect.fn('unarchiveSession')(
  function* (registry: Registry, arg: SessionTarget) {
    yield* sessionSpan(arg);
    yield* Effect.logInfo('Unarchiving session').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
    updateHarnessSnapshot(registry, arg.launchTarget, current => setSessionArchived(current, arg.sessionId, false));
    if (canCallArchive(registry, arg.launchTarget)) {
      yield* unarchiveOnAgent(arg.launchTarget, arg.sessionId);
    }
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('unarchiveSession', arg)),
);

/** Archive each target in order, continuing past failures; then fail with the first failure. */
export const archiveSessions = (registry: Registry, targets: readonly SessionTarget[]) =>
  forEachTargetContinuing(targets, target => archiveSession(registry, target));

/** Unarchive each target in order, continuing past failures; then fail with the first failure. */
export const unarchiveSessions = (registry: Registry, targets: readonly SessionTarget[]) =>
  forEachTargetContinuing(targets, target => unarchiveSession(registry, target));

/** Rename: optimistic title patch; on RPC failure restore the previous title only if it is still the optimistic one. */
export const renameSession = Effect.fn('renameSession')(
  function* (registry: Registry, arg: SessionTarget & { readonly title: string }) {
    yield* sessionSpan(arg);
    const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'renameSession');
    if (snapshot === undefined) {
      return false;
    }
    yield* requireAgentCapability(snapshot.agentCapabilities, arg.launchTarget, 'sessionRename');

    const entryFor = (current: BackendHarnessSnapshot) =>
      current.sessionHistory.find(item => item.sessionId === arg.sessionId);
    const previousTitle = entryFor(snapshot)?.title;
    const setTitle = (title: string | undefined) => {
      updateHarnessSnapshot(registry, arg.launchTarget, current =>
        replaceSessionHistory(current, applySessionInfoTitle(current.sessionHistory, arg.sessionId, title)),
      );
    };

    setTitle(arg.title);
    yield* renameOnAgent(arg.launchTarget, arg.sessionId, arg.title).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          if (entryFor(registry.get(backendHarnessSnapshotAtom(arg.launchTarget)))?.title === arg.title) {
            setTitle(previousTitle);
          }
        }),
      ),
    );
    return true;
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('renameSession', arg)),
);

/**
 * Stop tracking a Project: Deactivates each of its Active sessions concurrently (each Deactivate logs its own failure; the
 * first is raised at the end, never blocking the stop), resets Selected to a fresh Virtual draft when it belonged to the Project,
 * then removes the Project with its rows. Never deletes sessions or pins.
 */
export const stopTrackingProject = Effect.fn('stopTrackingProject')(function* (registry: Registry, cwd: string) {
  const { activeSessions, selectedInProject, virtualBoundInProject } = registry.get(projectMembershipAtom(cwd));
  const virtual = registry.get(virtualSessionAtom);
  // The Bound Virtual session is closed by discarding the blob below, not here; see `projectMembership` for the rule.
  const toDeactivate = activeSessions.filter(
    target => !(virtualBoundInProject && target.sessionId === virtual?.sessionId),
  );
  const exits = yield* Effect.forEach(toDeactivate, target => Effect.exit(deactivateSession(registry, target)), {
    concurrency: 'unbounded',
  });
  const selectedBefore = registry.get(selectedAtom);
  if (virtualBoundInProject) {
    yield* discardVirtual(registry);
    // The discard clears Selected unconditionally; an unrelated Selected session must survive it.
    if (!selectedInProject && selectedBefore !== undefined) registry.set(selectedAtom, selectedBefore);
  }
  // Selected belonged to the Project (or was just cleared by the discard): fall back to a Virtual draft, keeping
  // an existing unrelated one.
  if (selectedInProject || (virtualBoundInProject && registry.get(selectedAtom) === undefined)) {
    yield* ensureVirtual(registry, {});
  }
  clearHandoffSourcesOfProject(registry, cwd);
  yield* removeProjectEverywhere(registry, cwd);
  clearSelectedIfMissing(registry);
  const failed = exits.find(Exit.isFailure);
  if (failed !== undefined) {
    return yield* failed;
  }
});

/** Options of one launch target's reactivation. */
type GroupOptions = {
  /** Deactivating may cancel in-flight Prompt turns. Without this, a turn found at any point stops the group. */
  readonly interruptTurns: boolean;
  /** Runs right after the restart succeeded, before the sessions are Activated; its failure counts as a restart failure. */
  readonly afterRestart?: Effect.Effect<void, { readonly message: string }>;
};

type ReactivateOptions = GroupOptions & {
  /** Only this launch target, restarted even with no active sessions (Rescan models: the live Provider is stale). */
  readonly only?: AgentLaunchTarget;
};

/** How a launch target's group ended: `TurnsRunning` = a turn was found and nothing was left Deactivated. */
type GroupOutcome = 'Restarted' | 'TurnsRunning' | { readonly restartFailed: string };

/** The session or any Spawned child below it (on any launch target) is mid-turn: Deactivate would cancel it. */
const inPrompt = (registry: Registry, target: SessionTarget) => hasLiveTurnInTree(registry, target);

const activateGroup = (registry: Registry, launchTarget: AgentLaunchTarget, group: readonly SessionTarget[]) =>
  Effect.forEach(
    group,
    target =>
      activateSession(registry, { ...target, keepSelection: true }).pipe(
        Effect.catchTag('AgentCapabilityMissing', error =>
          Effect.sync(() => {
            updateHarnessSnapshot(registry, launchTarget, current =>
              failActivation(
                current,
                target.sessionId,
                [{ message: `${error.message} Start a new session to continue.` }],
                undefined,
              ),
            );
          }),
        ),
        logSessionFailure('reactivateActiveSessions activate', target),
        Effect.ignore,
      ),
    { concurrency: 1 },
  );

/** Deactivate every session of one launch target, restart its Provider, then Activate them again. */
const reactivateTargetGroup = Effect.fnUntraced(function* (
  registry: Registry,
  restartBackend: RestartBackend,
  launchTarget: AgentLaunchTarget,
  group: readonly SessionTarget[],
  options: GroupOptions,
) {
  // Without consent, a turn that started after the caller's check stops us here, and again before each Deactivate (the
  // sync check and that Deactivate's cancel share one fiber step), so a turn is never cancelled unagreed.
  const deactivated: SessionTarget[] = [];
  for (const target of group) {
    if (!options.interruptTurns && inPrompt(registry, target)) {
      yield* activateGroup(registry, launchTarget, deactivated);
      return 'TurnsRunning' as const;
    }
    yield* deactivateSession(registry, target).pipe(Effect.ignore);
    deactivated.push(target);
  }
  // The restart drops a Bound Virtual draft's target and Config; capture them to restore it after.
  const virtualBefore = registry.get(virtualSessionAtom);
  // Restart rather than only close and resume: a Provider (Codex) may ignore changed MCP servers on a resume after a close.
  const restartError = yield* restartBackend(launchTarget, registry).pipe(
    Effect.andThen(options.afterRestart ?? Effect.void),
    Effect.as(undefined),
    Effect.catch(error => Effect.succeed(error)),
  );
  if (restartError !== undefined) {
    yield* Effect.logError('reactivateActiveSessions restart failed', restartError).pipe(
      annotateLaunchTargetLogs(launchTarget),
    );
    // The sessions stay inactive: say so in each one's chat (the "Activation failed" banner with Retry).
    const reason = 'reason' in restartError ? restartError.reason : restartError.message;
    const message = `Provider restart failed: ${reason}`;
    updateHarnessSnapshot(registry, launchTarget, current =>
      group.reduce((next, target) => failActivation(next, target.sessionId, [{ message }], undefined), current),
    );
    return { restartFailed: reason };
  }
  yield* activateGroup(registry, launchTarget, group);
  if (virtualBefore?.launchTarget === launchTarget) {
    yield* restoreVirtualAfterProviderRestart(registry, virtualBefore);
  }
  return 'Restarted' as const;
});

/** Generous: a cold hub start (Node spawn) can outlast a session RPC's own settle window. */
const HUB_SETTLE_TIMEOUT = Duration.minutes(1);
/** One reactivation at a time per registry, so a second change never starts while the first holds a session between steps. */
const reactivateLocks = new WeakMap<Registry, Semaphore.Semaphore>();
const reactivateLockOf = (registry: Registry) => {
  const existing = reactivateLocks.get(registry);
  if (existing !== undefined) return existing;
  const lock = Semaphore.makeUnsafe(1);
  reactivateLocks.set(registry, lock);
  return lock;
};

/**
 * Reactivate every active session (all launch targets) so its `session/load` / `session/resume` re-reads the current
 * Experimental: App Orchestrated Agents state: Deactivate (cancels a running Prompt turn, ends Spawned subagent
 * children, closes on the agent, revokes the credential), then restart the Provider (Codex ignores changed MCP
 * servers on a resume after a close) and Activate again. Waits for the hub to leave `connecting` first. Spawned
 * subagent sessions are skipped (they end with their parent); the Bound Virtual session is rebound instead. One
 * session's failure is logged and never blocks the others; a Provider that fails to restart keeps its sessions inactive
 * and never blocks other Providers; Selected is kept. Only Providers with sessions to reactivate restart, never a
 * stopped one. Each launch target's Deactivate + restart + Activate group is uninterruptible and serialized, so a second
 * change mid-run never leaves a session Deactivated.
 */
export const reactivateActiveSessions = Effect.fn('reactivateActiveSessions')(function* (
  registry: Registry,
  restartBackend: RestartBackend,
  options: ReactivateOptions = { interruptTurns: true },
) {
  const { only } = options;
  yield* awaitHubSettled(HUB_SETTLE_TIMEOUT);
  // An in-flight Bind / Materialize decides whether the Virtual session counts as Bound below.
  yield* awaitVirtualSettled(registry);
  return yield* reactivateLockOf(registry).withPermits(1)(
    Effect.gen(function* () {
      // Re-checked here, under the lock and after every wait: a turn may have started since the caller looked.
      if (
        only !== undefined &&
        !options.interruptTurns &&
        sessionsInTurn(registry.get(backendHarnessSnapshotAtom(only))) > 0
      ) {
        return new Map<AgentLaunchTarget, GroupOutcome>([[only, 'TurnsRunning']]);
      }
      const virtual = registry.get(virtualSessionAtom);
      const links = registry.get(subagentLinksAtom);
      // A Provider the user stopped is never started by this; its sessions are already inactive.
      const targets = sessionsToReactivate(
        MOUNTED_AGENT_LAUNCH_TARGETS.filter(launchTarget => only === undefined || launchTarget === only).map(
          launchTarget => ({
            launchTarget,
            snapshot: registry.get(backendHarnessSnapshotAtom(launchTarget)),
          }),
        ),
        target =>
          registry.get(backendDesiredStateAtom(target.launchTarget)) === 'stopped' ||
          isChildIn(links, target) ||
          (virtual?.launchTarget === target.launchTarget && virtual.sessionId === target.sessionId),
      );
      const selectedBefore = registry.get(selectedAtom);
      // A Spawned subagent child on another target would otherwise die with that target's restart before its
      // parent's group ends its links.
      // Without consent, a child's turn (any launch target, also one started while an earlier end awaited) blocks
      // here before it is cancelled; children already ended were idle.
      for (const target of targets) {
        const blocked = yield* endSpawnedChildren(
          registry,
          target,
          options.interruptTurns
            ? undefined
            : link => inPrompt(registry, { launchTarget: link.childLaunchTarget, sessionId: link.childSessionId }),
        );
        if (blocked && only !== undefined) {
          return new Map<AgentLaunchTarget, GroupOutcome>([[only, 'TurnsRunning']]);
        }
      }
      const groups = Map.groupBy(targets, target => target.launchTarget);
      if (only !== undefined && !groups.has(only) && registry.get(backendDesiredStateAtom(only)) !== 'stopped') {
        groups.set(only, []);
      }
      const outcomes = new Map<AgentLaunchTarget, GroupOutcome>();
      yield* Effect.forEach(
        [...groups],
        ([launchTarget, group]) =>
          reactivateTargetGroup(registry, restartBackend, launchTarget, group, options).pipe(
            Effect.uninterruptible,
            Effect.tap(outcome => Effect.sync(() => outcomes.set(launchTarget, outcome))),
          ),
        { concurrency: 1 },
      );
      // Deactivate clears Selected when it was the reactivated session; put it back unless the user moved meanwhile.
      if (selectedBefore?._tag === 'Session' && registry.get(selectedAtom) === undefined) {
        registry.set(selectedAtom, selectedBefore);
      }
      yield* rebindVirtual(registry);
      return outcomes;
    }),
  );
});

/** What a Rescan models run did. `TurnsRunning`: nothing was done (no restart, nothing Deactivated) because a Prompt turn is in flight and the caller did not agree to interrupt it. */
export type RescanModelsOutcome = 'AlreadyRunning' | 'Rescanned' | 'TurnsRunning';

/** The Rescan found changes but could not apply them: the Provider did not come back, so its sessions are inactive and the previous models were kept. */
export class RescanRestartFailed extends Schema.TaggedError<RescanRestartFailed>()('RescanRestartFailed', {
  launchTarget: Schema.String,
  reason: Schema.String,
}) {}

/** One Rescan per registry and launch target at a time (the restart replaces the Backend connection, so the flag lives here). */
const rescansInFlight = new WeakMap<Registry, Set<AgentLaunchTarget>>();

/**
 * Rescan models for a launch target: probe a fresh Provider process, then, when the catalog changed, restart the live
 * Provider (it predates the scan: it would refuse the new models and its next `session/new` would put the stale list
 * back) and reactivate its sessions (`reactivateActiveSessions`). The fresh index is published only after the restart,
 * on the new connection and before the sessions Activate, so no RPC of the old process can overwrite it. A failed probe
 * touches nothing; a failed restart fails `RescanRestartFailed` and keeps the previous index. A Prompt turn is never
 * cancelled without `interruptTurns`: it is checked up front, again under the reactivation lock, and before each
 * Deactivate, and any turn found yields `TurnsRunning` with every session left Active.
 */
export const rescanModels = Effect.fn('rescanModels')(function* <E, R>(
  registry: Registry,
  restartBackend: RestartBackend,
  launchTarget: AgentLaunchTarget,
  probe: Effect.Effect<ConfigOptionIndex, E, R>,
  options: { readonly interruptTurns: boolean },
) {
  const inFlight = rescansInFlight.get(registry) ?? new Set<AgentLaunchTarget>();
  rescansInFlight.set(registry, inFlight);
  if (inFlight.has(launchTarget)) {
    return 'AlreadyRunning' as const;
  }
  if (!options.interruptTurns && sessionsInTurn(registry.get(backendHarnessSnapshotAtom(launchTarget))) > 0) {
    return 'TurnsRunning' as const;
  }
  inFlight.add(launchTarget);
  return yield* Effect.gen(function* () {
    const index = yield* probeConfigOptionIndex(launchTarget, probe);
    if (JSON.stringify(registry.get(configOptionIndexAtom(launchTarget))) === JSON.stringify(index)) {
      return 'Rescanned' as const;
    }
    const publish = publishRescannedIndex(launchTarget, index).pipe(
      Effect.mapError(error => ({ message: `${error._tag}: ${launchTarget} is not connected` })),
    );
    const outcome = (yield* reactivateActiveSessions(registry, restartBackend, {
      afterRestart: publish,
      interruptTurns: options.interruptTurns,
      only: launchTarget,
    })).get(launchTarget);
    if (outcome === 'TurnsRunning') {
      return 'TurnsRunning' as const;
    }
    if (outcome === 'Restarted') {
      return 'Rescanned' as const;
    }
    return yield* new RescanRestartFailed({
      launchTarget,
      reason: outcome === undefined ? 'the provider is stopped' : outcome.restartFailed,
    });
  }).pipe(Effect.ensuring(Effect.sync(() => inFlight.delete(launchTarget))));
});
