import type { HostServices } from '@lib/context-services';
import { acpErrorData, acpErrorMessage, RewindRefusalReason } from '@lib/effect-acp';
import { normalizeProjectDirectories } from '@lib/hoa-home';
import { ACP_FORK_SOURCE_SESSION_ID, ACP_FORKED_SESSION_ID, ACP_SESSION_LOAD_MODE } from '@lib/hub/telemetryKeys';
/**
 * Session lifecycle verbs: Activate, Deactivate, Fork, Archive / Unarchive and Rename. Delete and Archive a Project are in
 * `sessionTeardown.ts`; reactivation and rescan are in `sessionReactivation.ts`. Plain `(registry, input) => Effect` functions, so any caller (the AtomFns at the
 * React edge, the Idle session sweep, Workspace folders, Import) composes them with ordinary Effect concurrency: one
 * verb's run never interrupts another's.
 */
import { Effect, Exit, Option, Redacted, Schema, Stream } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import {
  applySessionInfoTitle,
  defectsFromActivationFailure,
  isRewindPending,
  isSessionActiveOrActivating,
  normalizeConfigOptions,
  resolveSessionCwd,
} from '../host/acpSessionBootstrap.ts';
import type { BackendHarnessSnapshot, NormalizedSessionInfo } from '../host/acpSessionBootstrap.ts';
import { AgentCapabilityMissing, requireAgentCapability } from '../host/agentCapabilities.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { closeOnAgent } from '../host/closeOnAgent.ts';
import {
  reachedConfigRestoreNotices,
  restoreConfigValues,
  unavailableModelReset,
} from '../host/configOptionIndexUi.ts';
import { configValuesFromOptions } from '../host/configProbe.ts';
import type { ForkPoint } from '../host/forkPoint.ts';
import {
  applyLoadedConfiguration,
  beginActivation,
  beginSessionClose,
  endSessionClose,
  failActivation,
  finishActivation,
  holdsRewind,
  markActivationCwdMissing,
  markSessionInactive,
  replaceSessionHistory,
  setConfigRestoreNotices,
  setSessionArchived,
  upsertIntoSnapshot,
} from '../host/harnessStateTransitions.ts';
import { fallbackFailureMessage, reopenFailureMessage, resolveLoadCwd, resolveReopenCwd } from '../host/loadCwd.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { effectiveCwdOf } from '../host/reopenCwd.ts';
import { isAcpError } from '../host/requestError.ts';
import { normalizeSessionDirectories, resolveSessionDirectories, sameDirectories } from '../host/sessionDirectories.ts';
import type { SessionDirectories } from '../host/sessionDirectories.ts';
import { historyEntryFromNew } from '../host/sessionMaterialize.ts';
import {
  archiveSession as archiveOnAgent,
  forkSession as forkOnAgent,
  loadSession,
  renameSession as renameOnAgent,
  resumeSession,
  rewindSession as rewindOnAgent,
  unarchiveSession as unarchiveOnAgent,
} from '../host/sessionRpc.ts';
import { patchSession } from '../host/sessionSnapshot.ts';
import { normalizeSystemPrompt } from '../host/sessionSystemPrompt.ts';
import { annotateLaunchTargetLogs, annotateSessionLogs } from '../host/sessionTelemetry.ts';
import { rewindablePosition, trimTranscriptToCursor } from '../host/sessionUpdateReducer.ts';
import type { SessionTranscript } from '../host/sessionUpdateReducer.ts';
import { hasWorkingSubagent, sessionHasLiveWork } from '../host/subagent.ts';
import { backendHarnessSnapshotAtom, configOptionIndexAtom, requireLaunchTargetUsable } from './backendState.atoms.ts';
import { cancelPrompt } from './chat.atoms.ts';
import { modifyHarnessSnapshot, updateHarnessSnapshot } from './harnessSnapshot.ts';
import { projectsAtom, workspaceFilesAtom } from './projectsState.atoms.ts';
import { reportRequestError } from './reportRequestError.ts';
import { rpcWireLogAtom } from './rpcWireLog.ts';
import { applySessionConfigValues } from './sessionConfigChange.ts';
import {
  clearSelectionOf,
  logSessionFailure,
  sessionSpan,
  updateAndClearSelection,
  usableHarness,
  usableHarnessOrSkip,
} from './sessionVerb.ts';
import type { Registry } from './sessionVerb.ts';
import { endSpawnedChildren } from './spawnedSubagent/index.ts';
import { trackSession } from './trackSession.ts';
import { modelPickerPrefsAtom } from './userSettings/userSettingsDocument.atoms.ts';
import { select } from './virtualSession.atoms.ts';
import { readWorkspaceFileState } from './workspaceFiles.atoms.ts';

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

/** Use the running folder for an in-place edit, or require the folder confirmed for a relocation. */
type ReopenFolder =
  | { readonly liveCwd?: string; readonly expectedCwd?: never }
  | { readonly liveCwd?: never; readonly expectedCwd: string };

export type ReopenOptions = ReopenFolder & {
  readonly forceLoad?: true;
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
  const useResume = options.forceLoad !== true && snapshot.agentCapabilities.sessionResume && hasHistory;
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
  // A move's destination wins. Otherwise the cached snapshot's cwd does, unless a move since undone stamped it.
  const reopenCwd = options.liveCwd === undefined ? historyEntry?.reopenCwd : undefined;
  // Never swapped for another folder: a move's destination, or the one the caller expects.
  const pinnedCwd = options.expectedCwd ?? reopenCwd ?? undefined;
  const cwd =
    options.liveCwd ??
    pinnedCwd ??
    (existingSession?.cwdFromMove === true
      ? resolveSessionCwd(historyEntry?.cwd, existingSession.cwd)
      : resolveSessionCwd(existingSession?.cwd, historyEntry?.cwd));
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

  // A deleted worktree: load from the owning Project's folder this once; the stored cwd (the Session's own) is untouched.
  const loadCwd =
    options.liveCwd !== undefined
      ? ({ _tag: 'Stored' } as const)
      : pinnedCwd === undefined
        ? yield* resolveLoadCwd(
            cwd,
            registry.get(projectsAtom).find(project => project.id === historyEntry?.projectId),
            registry.get(workspaceFilesAtom),
          )
        : yield* resolveReopenCwd(arg.launchTarget, pinnedCwd);
  // The Workspace file's current folders (minus the stored cwd) replace the stored list; the cwd itself never changes.
  const directories = yield* currentWorkspaceDirectories(storedDirectories, cwd);
  // The cwd and directories lookups yield: a reconnect meanwhile means this connection's session must not start on the new one.
  if (!sameConnection()) return { _tag: 'Rejected' } as const satisfies ReopenResult;
  // The lookups above yield: a concurrent reopen may have started or finished this Session meanwhile. Its state, not the
  // snapshot read before them, decides: never load it twice, nor fail an active one for an unavailable path.
  const latest = registry.get(backendHarnessSnapshotAtom(arg.launchTarget)).sessions[arg.sessionId];
  if (latest !== undefined && isSessionActiveOrActivating(latest.status)) {
    yield* Effect.logInfo('activateSession skipped; became active/activating meanwhile').pipe(
      annotateSessionLogs(arg.launchTarget, arg.sessionId),
    );
    return { _tag: 'AlreadyActive' } as const satisfies ReopenResult;
  }
  // The History row read above is how the Session is known to belong to its Project. An archive cleanup that ran during
  // the yields since (unarchive, Project cwd and directories lookups) dropped it, and a Session activated now would be Active with no owner
  // to find it by: never start it. (A candidate row is committed with the activation, so it is not subject to this.)
  const latestEntry = registry
    .get(backendHarnessSnapshotAtom(arg.launchTarget))
    .sessionHistory.find(entry => entry.sessionId === arg.sessionId);
  if (
    options.expectedCwd !== undefined &&
    (latestEntry === undefined || effectiveCwdOf(latestEntry) !== options.expectedCwd)
  ) {
    yield* Effect.logWarning('Session activation rejected; it was moved again').pipe(
      annotateSessionLogs(arg.launchTarget, arg.sessionId),
    );
    const message =
      'The session was moved again while it was closing, so it was not reopened. Retry to use its latest folder.';
    if (latestEntry !== undefined) {
      updateHarnessSnapshot(registry, arg.launchTarget, current =>
        failActivation(current, arg.sessionId, [{ message }], undefined),
      );
    }
    return { _tag: 'Rejected' } as const satisfies ReopenResult;
  }
  // A move or restore during those yields also outdates the folder checked above.
  if (
    historyEntry !== undefined &&
    historyEntry !== options.candidate &&
    (latestEntry === undefined || latestEntry.reopenCwd !== historyEntry.reopenCwd)
  ) {
    yield* Effect.logWarning('Session activation rejected; its History row left or moved meanwhile').pipe(
      annotateSessionLogs(arg.launchTarget, arg.sessionId),
    );
    return { _tag: 'Rejected' } as const satisfies ReopenResult;
  }
  if (loadCwd._tag === 'Unavailable') {
    yield* Effect.logError('Session activation failed; no folder to reopen it in').pipe(
      annotateSessionLogs(arg.launchTarget, arg.sessionId),
    );
    updateHarnessSnapshot(registry, arg.launchTarget, current =>
      failActivation(current, arg.sessionId, [{ message: loadCwd.message }], undefined),
    );
    return { _tag: 'LoadFailed' } as const satisfies ReopenResult;
  }
  const wireCwd = loadCwd._tag === 'Fallback' ? loadCwd.cwd : cwd;
  const previousTranscript = existingSession?.transcript;
  updateHarnessSnapshot(registry, arg.launchTarget, current =>
    beginActivation(
      current,
      arg.sessionId,
      cwd,
      useResume ? 'resume' : 'load',
      directories,
      options.candidate !== undefined && !current.sessionHistory.some(entry => entry.sessionId === arg.sessionId),
      pinnedCwd !== undefined || (options.liveCwd !== undefined && existingSession?.cwdFromMove === true),
    ),
  );

  const exit = yield* Effect.exit(
    useResume
      ? resumeSession(arg.launchTarget, arg.sessionId, wireCwd, { ...directories, ...reopenPrompt })
      : loadSession(arg.launchTarget, arg.sessionId, wireCwd, { ...directories, ...reopenPrompt }),
  );

  if (!sameConnection()) return { _tag: 'Rejected' } as const satisfies ReopenResult;

  if (Exit.isFailure(exit)) {
    yield* Effect.logError('Session activation failed').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
    // The RPC wire log's latest failure data, else the cause's defects.
    const defects = defectsFromActivationFailure(registry.get(rpcWireLogAtom(arg.launchTarget)), exit.cause);
    updateHarnessSnapshot(registry, arg.launchTarget, current =>
      failActivation(
        current,
        arg.sessionId,
        loadCwd._tag === 'Fallback'
          ? [{ message: fallbackFailureMessage(loadCwd) }, ...defects]
          : pinnedCwd === undefined
            ? defects
            : [{ message: reopenFailureMessage(pinnedCwd) }, ...defects],
        previousTranscript,
      ),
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

/** A Rewind was still pending when the close gave up waiting: nothing was closed. */
export class SessionCloseBlocked extends Schema.TaggedError<SessionCloseBlocked>()('SessionCloseBlocked', {
  message: Schema.String,
}) {}

/**
 * Deactivate (desktop glossary): a pending Rewind finishes first and no new one starts
 * (still pending after 30 seconds: {@link SessionCloseBlocked}, nothing is closed); then Prompt turn cancel when the Session has live work (a failed cancel never blocks the
 * close), end the Spawned subagent children it started, `session/close` on the agent (fail-closed when advertised: the
 * Session then stays active and the error is raised; best-effort otherwise), mark it `inactive`, and clear Selected when
 * it was this Session. Skipped while the backend is not usable.
 */
export const deactivateSession = Effect.fn('deactivateSession')(
  function* <E = never, R = never>(
    registry: Registry,
    arg: SessionTarget & { readonly keepSelection?: true; readonly beforeClose?: Effect.Effect<void, E, R> },
  ) {
    yield* sessionSpan(arg);
    const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'deactivateSession');
    if (snapshot === undefined) {
      return;
    }

    // Marked before the first wait, so no Rewind can start or dispatch underneath the close.
    updateHarnessSnapshot(registry, arg.launchTarget, current => beginSessionClose(current, arg.sessionId));
    yield* Effect.gen(function* () {
      // The Rewind request has no timeout of its own, and `session/close` must never overlap it.
      const settled = yield* AtomRegistry.toStream(registry, backendHarnessSnapshotAtom(arg.launchTarget)).pipe(
        Stream.filter(({ sessions }) => !isRewindPending(sessions[arg.sessionId])),
        Stream.runHead,
        Effect.timeoutOption('30 seconds'),
      );
      if (Option.isNone(settled)) {
        return yield* new SessionCloseBlocked({
          message: 'Edit from here is still in progress, so the session was not closed. Try again.',
        });
      }

      const latest = registry.get(backendHarnessSnapshotAtom(arg.launchTarget));
      const closing = latest.sessions[arg.sessionId];
      if (closing !== undefined && sessionHasLiveWork(latest, closing)) {
        yield* cancelPrompt(registry, arg).pipe(Effect.ignore);
      }

      // Children the Harness started for this session end with it (a Prompt turn cancel alone spares background ones).
      yield* endSpawnedChildren(registry, arg);

      yield* Effect.logInfo('Deactivating session').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
      yield* arg.beforeClose ?? Effect.void;
      yield* closeOnAgent(snapshot.agentCapabilities, arg.launchTarget, arg.sessionId);

      updateHarnessSnapshot(registry, arg.launchTarget, current => markSessionInactive(current, arg.sessionId));
      if (arg.keepSelection !== true) yield* clearSelectionOf(registry, arg.sessionId);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          updateHarnessSnapshot(registry, arg.launchTarget, current => endSessionClose(current, arg.sessionId));
        }),
      ),
    );
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('deactivateSession', arg)),
);

/**
 * Fork: `session/fork`, then treat the result like a `session/list` row (tracked, not active) and Activate it through
 * the normal path (empty local transcript ⇒ `session/load`) so the agent hydrates / replays — vendors' fork may not leave
 * the new id live the way the unstable spec implies.
 */
export const forkSession = Effect.fn('forkSession')(
  function* (
    registry: Registry,
    arg: SessionTarget & {
      readonly cwd: string;
      readonly directories?: readonly string[];
      readonly atMessage?: ForkPoint;
    },
  ) {
    yield* sessionSpan(arg);
    const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'forkSession');
    if (snapshot === undefined) {
      return false;
    }
    yield* requireAgentCapability(snapshot.agentCapabilities, arg.launchTarget, 'sessionFork');

    // The fork inherits the source's Additional directories (and workspace file) unless the user changed them for it.
    const sourceEntry = snapshot.sessionHistory.find(entry => entry.sessionId === arg.sessionId);
    const sourceSession = arg.sessionId in snapshot.sessions ? snapshot.sessions[arg.sessionId] : undefined;
    const inherited = resolveSessionDirectories(sourceSession, sourceEntry);
    const wanted = arg.directories === undefined ? undefined : normalizeProjectDirectories(arg.cwd, arg.directories);
    const directories =
      wanted === undefined || sameDirectories(wanted, inherited.additionalDirectories)
        ? inherited
        : normalizeSessionDirectories({
            additionalDirectories: wanted,
            directoriesEdited: true,
            ...(inherited.workspaceFile === undefined ? {} : { workspaceFile: inherited.workspaceFile }),
          });

    const forkRequest =
      arg.atMessage === undefined
        ? forkOnAgent(arg.launchTarget, arg.sessionId, arg.cwd, directories)
        : forkOnAgent(arg.launchTarget, arg.sessionId, arg.cwd, { ...directories, atMessage: arg.atMessage });
    const result = yield* forkRequest.pipe(reportRequestError(registry, arg, 'session/fork'));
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

    yield* trackSession(registry, arg.launchTarget, historyEntry, {
      inheritFrom: { launchTarget: arg.launchTarget, sessionId: arg.sessionId },
      origin: 'fork',
    });
    yield* activateSession(registry, { launchTarget: arg.launchTarget, sessionId: forkedSessionId });
    yield* Effect.logInfo('UI forkSession complete').pipe(
      Effect.annotateLogs({ [ACP_FORK_SOURCE_SESSION_ID]: arg.sessionId }),
      annotateSessionLogs(arg.launchTarget, forkedSessionId),
    );
    return true;
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('forkSession', arg)),
);

export class SessionRewindRunningTurn extends Schema.TaggedError<SessionRewindRunningTurn>()(
  'SessionRewindRunningTurn',
  {},
) {}
/** The Session cannot take an edit right now, though no Turn is running. */
export class SessionRewindUnavailable extends Schema.TaggedError<SessionRewindUnavailable>()(
  'SessionRewindUnavailable',
  { reason: Schema.Literals(['config', 'inactive', 'interaction', 'rewind']) },
) {}
export class SessionRewindCursorUnavailable extends Schema.TaggedError<SessionRewindCursorUnavailable>()(
  'SessionRewindCursorUnavailable',
  { cursorId: Schema.String },
) {}
export class SessionRewindRefused extends Schema.TaggedError<SessionRewindRefused>()('SessionRewindRefused', {
  reason: RewindRefusalReason,
}) {}

const rejectedCursorId = Schema.decodeUnknownOption(Schema.Struct({ cursorId: Schema.String }));

const isInvalidRewindCursor = (error: unknown, sessionId: string, cursorId: string): boolean => {
  if (!isAcpError(error) || error.code !== -32602) return false;
  const data = Option.getOrUndefined(rejectedCursorId(acpErrorData(error)));
  return (
    data?.cursorId === cursorId &&
    acpErrorMessage(error).endsWith(`Cursor ${cursorId} is not a rewind position of session ${sessionId}`)
  );
};

const removeRejectedCursor = (transcript: SessionTranscript, cursorId: string): SessionTranscript => {
  const cursors = new Map(transcript.cursors);
  cursors.delete(cursorId);
  return { ...transcript, cursors };
};

export const rewindSession = Effect.fn('rewindSession')(
  function* (registry: Registry, arg: SessionTarget & { readonly cursorId: string; readonly owner: string }) {
    yield* sessionSpan(arg);
    const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'rewindSession');
    if (snapshot === undefined) return false;
    if (!holdsRewind(snapshot, arg.sessionId, arg.owner)) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    yield* requireAgentCapability(snapshot.agentCapabilities, arg.launchTarget, 'sessionRewind');
    if (
      snapshot.sessions[arg.sessionId]?.pendingClientRequest === 'prompt' ||
      hasWorkingSubagent(snapshot.subagents, arg.sessionId)
    ) {
      return yield* new SessionRewindRunningTurn({});
    }
    // Never call the agent for a cursor the transcript cannot resolve: the trim would silently do nothing.
    const transcript = snapshot.sessions[arg.sessionId]?.transcript;
    if (transcript === undefined || rewindablePosition(transcript, arg.cursorId) === undefined) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    const cursor = transcript.cursors.get(arg.cursorId);
    if (cursor === undefined) return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    const result = yield* rewindOnAgent(arg.launchTarget, arg.sessionId, arg.cursorId).pipe(
      Effect.tapError(error =>
        Effect.sync(() => {
          if (!isInvalidRewindCursor(error, arg.sessionId, arg.cursorId)) return;
          updateHarnessSnapshot(registry, arg.launchTarget, current => {
            const session = current.sessions[arg.sessionId];
            if (
              !holdsRewind(current, arg.sessionId, arg.owner) ||
              session?.transcript.cursors.get(arg.cursorId) !== cursor
            ) {
              return current;
            }
            return {
              ...current,
              sessions: patchSession(current.sessions, arg.sessionId, existing => ({
                ...existing,
                transcript: removeRejectedCursor(existing.transcript, arg.cursorId),
              })),
            };
          });
        }),
      ),
      reportRequestError(registry, arg, '_session/rewind'),
    );
    if (result === undefined) return false;
    if (!result.rewound) return yield* new SessionRewindRefused({ reason: result.reason });
    // `false` when the trim was not applied: the caller must not restore the prompt then.
    return modifyHarnessSnapshot<boolean>(registry, arg.launchTarget, current => {
      // A run that lost its request (connection loss, inactivation) must not trim what replaced it.
      if (!holdsRewind(current, arg.sessionId, arg.owner)) return [false, current];
      const session = current.sessions[arg.sessionId];
      // The dispatched cursor: the Agent may retract it before it answers.
      const cursors = new Map(session.transcript.cursors).set(arg.cursorId, cursor);
      const trimmed = trimTranscriptToCursor({ ...session.transcript, cursors }, arg.cursorId);
      if (trimmed.items.length === session.transcript.items.length) return [false, current];
      return [
        true,
        {
          ...current,
          sessions: patchSession(current.sessions, arg.sessionId, existing => ({ ...existing, transcript: trimmed })),
        },
      ];
    });
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('rewindSession', arg)),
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
