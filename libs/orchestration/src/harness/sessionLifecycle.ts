/**
 * Session lifecycle: reopen (Activate, Import), Deactivate, Fork and Archive. Window-owned effects reach them through
 * {@link SessionLifecycleHooks}, each called at the point the lifecycle needs it, so late lookups read current values.
 */
import type { HostServices } from '@lib/context-services';
import { normalizeProjectDirectories } from '@lib/hoa-home';
import { DateTime, Effect, Exit, Option, Redacted, Schema, Stream } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import { ACP_SESSION_LOAD_MODE } from '../telemetryKeys.ts';
import {
  defectsFromActivationFailure,
  isRewindPending,
  isSessionActiveOrActivating,
  normalizeConfigOptions,
  resolveSessionCwd,
} from './acpSessionBootstrap.ts';
import type { BackendHarnessSnapshot, NormalizedSessionInfo, SessionSnapshot } from './acpSessionBootstrap.ts';
import { forkResponseTelemetry, forkSourceTelemetry } from './acpTelemetry.ts';
import { AgentCapabilityMissing, requireAgentCapability } from './agentCapabilities.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { configOptionIndexAtom } from './backendAtoms.ts';
import { closeOnAgent } from './closeOnAgent.ts';
import { reachedConfigRestoreNotices, restoreConfigValues, unavailableModelReset } from './configOptionIndexUi.ts';
import { configValuesFromOptions } from './configProbe.ts';
import type { ForkPoint } from './forkPoint.ts';
import { backendHarnessSnapshotAtom, committedHarnessSnapshot, updateHarnessSnapshot } from './harnessSnapshot.ts';
import {
  applyLoadedConfiguration,
  beginActivation,
  beginSessionClose,
  endSessionClose,
  failActivation,
  finishActivation,
  markActivationCwdMissing,
  markSessionInactive,
  setConfigRestoreNotices,
  setSessionArchived,
  upsertIntoSnapshot,
} from './harnessStateTransitions.ts';
import type { ModelPickerPrefs } from './modelPickerPrefs.ts';
import { reportRequestError } from './reportRequestError.ts';
import { rpcWireLogAtom } from './rpcWireLog.ts';
import { applySessionConfigValues } from './sessionConfigChange.ts';
import { normalizeSessionDirectories, resolveSessionDirectories, sameDirectories } from './sessionDirectories.ts';
import type { SessionDirectories } from './sessionDirectories.ts';
import { historyEntryFromNew } from './sessionMaterialize.ts';
import {
  archiveSession as archiveOnAgent,
  forkSession as forkOnAgent,
  loadSession,
  resumeSession,
  unarchiveSession as unarchiveOnAgent,
} from './sessionRpc.ts';
import { normalizeSystemPrompt } from './sessionSystemPrompt.ts';
import { annotateLaunchTargetLogs, annotateSessionLogs } from './sessionTelemetry.ts';
import { logSessionFailure, sessionSpan, usableHarnessOrSkip } from './sessionVerb.ts';
import type { Registry, SessionTarget } from './sessionVerb.ts';
import { canCallArchive } from './sessionVerbs.ts';
import { sessionHasLiveWork } from './subagent.ts';

/** The folder a `session/load` or `session/resume` is sent, or why there is none. */
export type LoadFolder =
  /** `failureMessage` leads the Session's failure when the Agent refuses this folder. */
  | { readonly _tag: 'Load'; readonly cwd: string; readonly failureMessage?: string }
  | { readonly _tag: 'Unavailable'; readonly message: string };

/** The folder the Session belongs in now: its Reopen cwd, else its Session cwd. */
/** Providers verified to honor a moved Session cwd on both load and resume. */
const HONORS_REOPEN_CWD: ReadonlySet<AgentLaunchTarget> = new Set(['claude-agent-acp', 'codex-acp']);

export const honorsReopenCwd = (launchTarget: AgentLaunchTarget): boolean => HONORS_REOPEN_CWD.has(launchTarget);

export const effectiveCwdOf = (session: { readonly cwd: string; readonly reopenCwd?: string | null | undefined }) =>
  session.reopenCwd ?? session.cwd;

/** Choose the supported reopen path before changing the Session or Selection. */
export const sessionReopenMode = (snapshot: BackendHarnessSnapshot, sessionId: string, forceLoad?: boolean) => {
  const session = snapshot.sessions[sessionId];
  if (session !== undefined && isSessionActiveOrActivating(session.status)) return 'already-active';
  if (forceLoad !== true && snapshot.agentCapabilities.sessionResume && (session?.transcript.items.length ?? 0) > 0) {
    return 'resume';
  }
  return snapshot.agentCapabilities.sessionLoad ? 'load' : 'unsupported';
};

const unsupportedHistoryMessage =
  'This agent cannot reopen this session because it does not support loading its history.';
export const unsupportedReopenMessage = `${unsupportedHistoryMessage} Start a new session to continue.`;

/** Window-owned effects and lookups of the lifecycle. Each runs where the lifecycle reaches that point. */
export type SessionLifecycleHooks<EUnavailable, RCancel, RClear, RDirectories, REnd, RLoad, RSelect, RTrack> = {
  /** Prompt turn cancel, with whatever the window drops along with it (the Queued message). */
  readonly cancelPrompt: (registry: Registry, target: SessionTarget) => Effect.Effect<unknown, unknown, RCancel>;
  /** Remember agent-side resources while Archive drops the local snapshot. */
  readonly retainArchived?: (target: SessionTarget, snapshot: BackendHarnessSnapshot, session: SessionSnapshot) => void;
  /** Clear Selected, only when it is this Session. */
  readonly clearSelection: (registry: Registry, sessionId: string) => Effect.Effect<void, never, RClear>;
  readonly endSpawnedChildren: (registry: Registry, target: SessionTarget) => Effect.Effect<void, never, REnd>;
  readonly loadFolder: (
    registry: Registry,
    request: {
      readonly cwd: string;
      readonly launchTarget: AgentLaunchTarget;
      readonly pinnedCwd: string | undefined;
      readonly projectId: string | undefined;
    },
  ) => Effect.Effect<LoadFolder, never, RLoad>;
  readonly modelPickerPrefs: (registry: Registry, launchTarget: AgentLaunchTarget) => ModelPickerPrefs;
  /** Fails unless the window may use this launch target (enabled, not switching runtimes). */
  readonly requireAvailable: (registry: Registry, launchTarget: AgentLaunchTarget) => Effect.Effect<void, EUnavailable>;
  readonly select: (registry: Registry, sessionId: string) => Effect.Effect<void, never, RSelect>;
  /** Track a forked Session, inheriting its source's Project. */
  readonly trackSession: (
    registry: Registry,
    launchTarget: AgentLaunchTarget,
    historyEntry: NormalizedSessionInfo,
    options: { readonly inheritFrom: SessionTarget; readonly origin: 'fork' },
  ) => Effect.Effect<unknown, never, RTrack>;
  readonly workspaceDirectories: (
    stored: SessionDirectories,
    cwd: string,
  ) => Effect.Effect<SessionDirectories, never, RDirectories>;
};

/** How {@link reopenSession} ended; a load failure is already recorded on the Session, a capability refusal is a typed failure. */
export type ReopenResult = {
  readonly _tag: 'Activated' | 'AlreadyActive' | 'CwdMissing' | 'LoadFailed' | 'Rejected' | 'Skipped';
};

/** What a successful commit hands back: applied together with the Session turning `active`, in one snapshot write. */
export type ReopenCommit<R = HostServices> = {
  /** Joins Session History in the same write that activates the Session. */
  readonly historyEntry?: NormalizedSessionInfo;
  /** Runs uninterruptibly right after that write, so an interruption never leaves it half applied. */
  readonly continuation?: Effect.Effect<void, never, R>;
};

/** Use the running folder for an in-place edit, or require the folder confirmed for a relocation. */
type ReopenFolder =
  | { readonly liveCwd?: string; readonly expectedCwd?: never }
  | { readonly liveCwd?: never; readonly expectedCwd: string };

export type ReopenOptions<R = HostServices> = ReopenFolder & {
  readonly forceLoad?: true;
  /** Import owns this replay. A History row that arrives independently keeps its metadata. */
  readonly provisional?: true;
  /** Used only when the Session has no History row (Import before its commit). */
  readonly candidate?: NormalizedSessionInfo;
  /**
   * Runs synchronously right after the load and Config restore succeeded and just before the Session turns `active`, with
   * the cwd and Additional directories the load actually used. Returning false ends the run `Rejected`, never activated.
   */
  readonly commit?: (used: {
    readonly cwd: string;
    readonly directories: SessionDirectories;
  }) => false | ReopenCommit<R>;
};

/** A Rewind was still pending when the close gave up waiting: nothing was closed. */
export class SessionCloseBlocked extends Schema.TaggedError<SessionCloseBlocked>()('SessionCloseBlocked', {
  message: Schema.String,
}) {}

/** Claim Delete synchronously so teardown cannot overlap a Rewind. */
export const beginSessionDelete = (registry: Registry, ref: SessionTarget): SessionCloseBlocked | undefined => {
  const snapshot = committedHarnessSnapshot(registry, ref.launchTarget);
  if (isRewindPending(snapshot.sessions[ref.sessionId]) || (snapshot.sessions[ref.sessionId]?.pendingCloses ?? 0) > 0) {
    return new SessionCloseBlocked({
      message: 'A session operation is still in progress. Try deleting again once it settles.',
    });
  }
  updateHarnessSnapshot(registry, ref.launchTarget, current => beginSessionClose(current, ref.sessionId));
  return undefined;
};

/** The lifecycle bound to the window's {@link SessionLifecycleHooks}. */
export const makeSessionLifecycle = <EUnavailable, RCancel, RClear, RDirectories, REnd, RLoad, RSelect, RTrack>(
  hooks: SessionLifecycleHooks<EUnavailable, RCancel, RClear, RDirectories, REnd, RLoad, RSelect, RTrack>,
) => {
  /**
   * The shared reopening of Activate and Import: `session/resume` when the Agent capabilities allow it and there is history,
   * else `session/load`, unarchiving first. Selects unless `keepSelection`. Never selects or tracks after the load.
   */
  const reopenSession = Effect.fnUntraced(function* <R = never>(
    registry: Registry,
    arg: SessionTarget & { readonly keepSelection?: true },
    options: ReopenOptions<R> = {},
  ) {
    yield* hooks.requireAvailable(registry, arg.launchTarget);
    const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'activateSession');
    if (snapshot === undefined) {
      return { _tag: 'Skipped' } as const satisfies ReopenResult;
    }
    // A result that arrives after a reconnect belongs to a connection that is gone: it must not touch the new one.
    const connection = snapshot.initializeResult;
    const sameConnection = () =>
      registry.get(backendHarnessSnapshotAtom(arg.launchTarget)).initializeResult === connection;

    const existingSession = arg.sessionId in snapshot.sessions ? snapshot.sessions[arg.sessionId] : undefined;
    const mode = sessionReopenMode(snapshot, arg.sessionId, options.forceLoad);
    if (mode === 'unsupported') {
      return yield* new AgentCapabilityMissing({
        capability: 'sessionLoad',
        launchTarget: arg.launchTarget,
        message: unsupportedHistoryMessage,
      });
    }
    const useResume = mode === 'resume';
    const historyEntry =
      options.provisional === true
        ? options.candidate
        : (snapshot.sessionHistory.find(entry => entry.sessionId === arg.sessionId) ?? options.candidate);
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
      if (options.provisional !== true) {
        updateHarnessSnapshot(registry, arg.launchTarget, current => setSessionArchived(current, arg.sessionId, false));
      }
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
      yield* hooks.select(registry, arg.sessionId);
    }

    // Fresh session/new already materializes an active local snapshot. Re-entering via
    // session/load (empty transcript ⇒ load) breaks Codex ("no rollout found for thread id").
    if (mode === 'already-active') {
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

    // Looked up late: the host reads its Projects and Workspace files at this point. A running folder is used as is.
    const loadFolder =
      options.liveCwd !== undefined
        ? ({ _tag: 'Load', cwd } as const satisfies LoadFolder)
        : yield* hooks.loadFolder(registry, {
            cwd,
            launchTarget: arg.launchTarget,
            pinnedCwd,
            projectId: historyEntry?.projectId,
          });
    // The Workspace file's current folders (minus the stored cwd) replace the stored list; the cwd itself never changes.
    const directories = yield* hooks.workspaceDirectories(storedDirectories, cwd);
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
    if (loadFolder._tag === 'Unavailable') {
      yield* Effect.logError('Session activation failed; no folder to reopen it in').pipe(
        annotateSessionLogs(arg.launchTarget, arg.sessionId),
      );
      updateHarnessSnapshot(registry, arg.launchTarget, current =>
        failActivation(current, arg.sessionId, [{ message: loadFolder.message }], undefined),
      );
      return { _tag: 'LoadFailed' } as const satisfies ReopenResult;
    }
    const wireCwd = loadFolder.cwd;
    const previousTranscript = existingSession?.transcript;
    updateHarnessSnapshot(registry, arg.launchTarget, current =>
      beginActivation(
        current,
        arg.sessionId,
        cwd,
        useResume ? 'resume' : 'load',
        directories,
        options.provisional === true ||
          (options.candidate !== undefined && !current.sessionHistory.some(entry => entry.sessionId === arg.sessionId)),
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
      const details =
        loadFolder.failureMessage !== undefined
          ? [{ message: loadFolder.failureMessage }, ...defects]
          : defects.length > 0
            ? defects
            : [{ message: 'Could not load the Session from its Provider.' }];
      updateHarnessSnapshot(registry, arg.launchTarget, current =>
        failActivation(current, arg.sessionId, details, previousTranscript),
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
        current =
          registry.get(backendHarnessSnapshotAtom(arg.launchTarget)).sessions[arg.sessionId]?.configuration ?? [];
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
          hooks.modelPickerPrefs(registry, arg.launchTarget),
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
  const activateSession = Effect.fn('activateSession')(function* (
    registry: Registry,
    arg: SessionTarget & { readonly keepSelection?: true },
  ) {
    yield* sessionSpan(arg);
    yield* reopenSession(registry, arg);
  });

  /**
   * Deactivate (desktop glossary): a pending Rewind finishes first and no new one starts
   * (still pending after 30 seconds: {@link SessionCloseBlocked}, nothing is closed); then Prompt turn cancel when the Session has live work (a failed cancel never blocks the
   * close), end the Spawned subagent children it started, `session/close` on the agent (fail-closed when advertised: the
   * Session then stays active and the error is raised; best-effort otherwise), mark it `inactive`, and clear Selected when
   * it was this Session. Skipped while the backend is not usable.
   */
  const deactivateSession = Effect.fn('deactivateSession')(
    function* <E = never, R = never>(
      registry: Registry,
      arg: SessionTarget & {
        readonly keepSelection?: true;
        readonly beforeClose?: Effect.Effect<void, E, R>;
        readonly beforeCancel?: Effect.Effect<void>;
        readonly canClose?: () => boolean;
        readonly onClosed?: Effect.Effect<void>;
      },
    ) {
      yield* sessionSpan(arg);
      const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'deactivateSession');
      if (snapshot === undefined || arg.canClose?.() === false) {
        return;
      }

      // Claim the close before the first wait so new Prompt turns and Rewinds cannot start.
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

        yield* arg.beforeCancel ?? Effect.void;
        const latest = registry.get(backendHarnessSnapshotAtom(arg.launchTarget));
        const closing = latest.sessions[arg.sessionId];
        if (closing !== undefined && sessionHasLiveWork(latest, closing)) {
          yield* hooks.cancelPrompt(registry, arg).pipe(Effect.ignore);
        }

        // Children the Harness started for this session end with it (a Prompt turn cancel alone spares background ones).
        yield* hooks.endSpawnedChildren(registry, arg);

        yield* Effect.logInfo('Deactivating session').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
        yield* arg.beforeClose ?? Effect.void;
        yield* closeOnAgent(snapshot.agentCapabilities, arg.launchTarget, arg.sessionId);

        updateHarnessSnapshot(registry, arg.launchTarget, current => markSessionInactive(current, arg.sessionId));
        if (arg.keepSelection !== true) yield* hooks.clearSelection(registry, arg.sessionId);
        yield* arg.onClosed ?? Effect.void;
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
  const forkSession = Effect.fn('forkSession')(
    function* <E = never, R = never>(
      registry: Registry,
      arg: SessionTarget & {
        readonly cwd: string;
        readonly directories?: readonly string[];
        readonly atMessage?: ForkPoint;
        readonly afterFork?: (entry: NormalizedSessionInfo) => Effect.Effect<void, E, R>;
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
      yield* Effect.annotateCurrentSpan(forkResponseTelemetry(result));

      const createdEntry = historyEntryFromNew(result, arg.cwd, DateTime.formatIso(yield* DateTime.now), directories);
      if (createdEntry === undefined) {
        yield* Effect.logError('forkSession skipped; fork result missing sessionId').pipe(
          annotateLaunchTargetLogs(arg.launchTarget),
        );
        return false;
      }
      const historyEntry =
        sourceEntry?.title !== undefined ? { ...createdEntry, title: sourceEntry.title } : createdEntry;

      yield* hooks.trackSession(registry, arg.launchTarget, historyEntry, {
        inheritFrom: { launchTarget: arg.launchTarget, sessionId: arg.sessionId },
        origin: 'fork',
      });
      yield* arg.afterFork?.(historyEntry) ?? Effect.void;
      if (arg.afterFork === undefined) {
        yield* activateSession(registry, { launchTarget: arg.launchTarget, sessionId: forkedSessionId });
      } else {
        yield* reopenSession(
          registry,
          { launchTarget: arg.launchTarget, sessionId: forkedSessionId },
          {
            candidate: historyEntry,
            commit: () => ({ historyEntry }),
          },
        );
      }
      yield* Effect.logInfo('UI forkSession complete').pipe(
        Effect.annotateLogs(forkSourceTelemetry(arg.sessionId)),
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
  const archiveSession = Effect.fn('archiveSession')(
    function* (registry: Registry, arg: SessionTarget) {
      yield* sessionSpan(arg);
      yield* Effect.logInfo('Archiving session').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
      const snapshot = committedHarnessSnapshot(registry, arg.launchTarget);
      const session = snapshot.sessions[arg.sessionId];
      if (session !== undefined && isSessionActiveOrActivating(session.status)) {
        hooks.retainArchived?.(arg, snapshot, session);
      }
      updateHarnessSnapshot(registry, arg.launchTarget, current => setSessionArchived(current, arg.sessionId, true));
      yield* hooks.clearSelection(registry, arg.sessionId);
      if (canCallArchive(registry, arg.launchTarget)) {
        yield* archiveOnAgent(arg.launchTarget, arg.sessionId);
      }
    },
    (effect, _registry, arg) => effect.pipe(logSessionFailure('archiveSession', arg)),
  );

  return { activateSession, archiveSession, deactivateSession, forkSession, reopenSession };
};
