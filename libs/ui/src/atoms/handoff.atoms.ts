import { isUsablePhase } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { HistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { ConfigOptionValues } from '@lib/orchestration/harness/configProbe';
import {
  buildPlanSeedPrompt,
  buildSourceHandoffPrompt,
  buildTargetHandoffSeedPrompt,
  SOURCE_HANDOFF_PROMPT,
} from '@lib/orchestration/harness/handoffDocument';
import type { HandoffMode, HandoffModeChoice } from '@lib/orchestration/harness/handoffMode';
import { effectiveSeedText, effectiveSourceGuidance } from '@lib/orchestration/harness/handoffMode';
import { modifyHarnessSnapshot, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { addCreatedSession } from '@lib/orchestration/harness/harnessStateTransitions';
import { withHandoffFrom, withHandoffTo } from '@lib/orchestration/harness/historyEntry';
import { describeError, RequestErrorDetail, requestErrorDetail } from '@lib/orchestration/harness/requestError';
import { configureNewSession } from '@lib/orchestration/harness/sessionConfigChange';
import { normalizeSessionDirectories } from '@lib/orchestration/harness/sessionDirectories';
import { historyEntryFromNew } from '@lib/orchestration/harness/sessionMaterialize';
import { createSession } from '@lib/orchestration/harness/sessionRpc';
import { annotateSessionLogs } from '@lib/orchestration/harness/sessionTelemetry';
import type { ChatItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import {
  HANDOFF_PROMPT_CHARS,
  HANDOFF_SOURCE_SESSION_ID,
  HANDOFF_TARGET_LAUNCH_TARGET,
  sessionAttributes,
} from '@lib/orchestration/telemetryKeys';
/** Cross-launch-target session handoff Atom fns. */
import { Cause, Deferred, Duration, Effect, Fiber, Option, Redacted, Schema } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { handoffCompleted } from '../analytics/catalog.ts';
import { captureEvent } from '../analytics/trackEvent.ts';
import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { handoffTargetDirectories, resolveHandoffSource } from '../host/handoffLocation.ts';
import { expectHandoff } from '../host/handoffSubmission.ts';
import { hubSessionModeAtom, runHubAction } from '../host/hubControl.ts';
import { currentHubUnavailableReason } from '../host/hubSessions.ts';
import { recordSessionLinkBestEffort } from '../host/hubStore.ts';
import { notifySessionAttention } from '../host/notifyAttention.ts';
import {
  backendHarnessSnapshotAtom,
  requireLaunchTargetUsable,
  selectedAtom,
  sourceSessionRecords,
} from './backendState.atoms.ts';
import {
  handoffInProgressAtom,
  handoffRunningAtom,
  handoffSourceKey,
  handoffSourcesAtom,
  updateHandoffSource,
} from './handoffState.atoms.ts';
import type { HandoffDelivery, HandoffFailure, HandoffFailureStage, HandoffSourceState } from './handoffState.atoms.ts';
import { cancelPromptTurn, sendPromptTurn } from './promptTurn.ts';
import { trackSession } from './trackSession.ts';
import { appOrchestratedAgentsEnabledAtom, currentUserSettings } from './userSettings/userSettingsDocument.atoms.ts';
import { select } from './virtualSession.atoms.ts';
import { requireProjectReady } from './workspaceFiles.atoms.ts';
import { ensureWorkspaceProject } from './workspaceProject.ts';
import { adoptIntoWorkstream, workstreamsAtom } from './workstreams.atoms.ts';

export { handoffInProgressAtom };

export class HandoffError extends Schema.TaggedError<HandoffError>()('HandoffError', {
  /** The turn was cancelled by the user: kept for retry, but not a failure to notify about. */
  cancelled: Schema.optionalKey(Schema.Boolean),
  detail: RequestErrorDetail,
  message: Schema.String,
}) {}

/**
 * Run one Handoff step's Prompt turn on `sessionId` (a full Send, never Steering). A refused, cancelled or failed turn
 * fails the Handoff; any other stop (a limit stop included) is completion. `onDispatched` runs once the Send was accepted.
 */
export const handoffPrompt = Effect.fn('handoffPrompt')(
  function* (
    registry: AtomRegistry.AtomRegistry,
    launchTarget: AgentLaunchTarget,
    sessionId: string,
    text: string,
    options: {
      /** Runs once the Send was accepted. */
      readonly onDispatched?: Effect.Effect<void>;
      /** A usage-limit failure counts as completion (the target's turn); the source turn must end cleanly. */
      readonly limitCompletes: boolean;
    } = { limitCompletes: true },
  ) {
    yield* Effect.logInfo('Handoff prompt').pipe(Effect.annotateLogs({ [HANDOFF_PROMPT_CHARS]: text.trim().length }));
    const result = yield* sendPromptTurn(registry, {
      launchTarget,
      sessionId,
      text,
      ...(options.onDispatched === undefined ? {} : { onDispatched: options.onDispatched }),
    }).pipe(
      Effect.catchTag('ComposerActionUnavailable', error => Effect.fail(new HandoffError({ message: error.message }))),
    );
    if (result._tag === 'Rejected') {
      return yield* new HandoffError({
        detail: requestErrorDetail(result.error),
        message: `The agent rejected the prompt (code ${result.error.code})`,
      });
    }
    if (result.stopReason === 'cancelled') {
      return yield* new HandoffError({ cancelled: true, message: `Session ${sessionId} prompt was cancelled` });
    }
    // The agent ended the turn normally but reported a failure with it; a usage limit is the session UI's to continue.
    if (result.failure !== undefined && !(options.limitCompletes && result.failure.category === 'limit')) {
      return yield* new HandoffError({
        detail: Redacted.make(
          [result.failure.title, result.failure.reason, result.failure.details].filter(Boolean).join(': '),
        ),
        message: 'The agent reported a failure',
      });
    }
  },
  (effect, _registry, launchTarget, sessionId) =>
    effect.pipe(
      // A cancel is not a failure (same policy as `logFailure` in `sessionRpc.ts`).
      Effect.tapCause(cause =>
        Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError('handoffPrompt failed', cause),
      ),
      annotateSessionLogs(launchTarget, sessionId),
    ),
);

/** How long a Handoff waits for the source agent to end the turn that asks it for the document. */
export const SOURCE_TURN_TIMEOUT = Duration.minutes(5);

/**
 * The source Handoff prompt, giving up after {@link SOURCE_TURN_TIMEOUT}: a stalled agent would otherwise leave the
 * Handoff in progress for good. The agent's turn is cancelled first, or it would keep running after the Handoff failed.
 */
export const handoffSourcePrompt = Effect.fnUntraced(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  prompt: string = SOURCE_HANDOFF_PROMPT,
) {
  const turn = yield* Effect.forkChild(
    handoffPrompt(registry, launchTarget, sessionId, prompt, { limitCompletes: false }),
  );
  const finished = yield* Fiber.join(turn).pipe(Effect.timeoutOption(SOURCE_TURN_TIMEOUT));
  if (Option.isNone(finished)) {
    yield* cancelPromptTurn(registry, { launchTarget, sessionId }).pipe(Effect.ignore);
    yield* Fiber.interrupt(turn);
    return yield* new HandoffError({
      message: 'The source agent did not finish its turn in time, so the Handoff was cancelled',
    });
  }
});

/** Where the target goes: next to the source (optionally with its own directories), or in another Project. */
export type HandoffLocation =
  | {
      readonly _tag: 'SourceProject';
      /** Target-only Additional directories; absent keeps the source's. */
      readonly additionalDirectories?: readonly string[];
    }
  /** `cwd`: the folder the destination was picked as (inside the Project's repo), kept as the target session's cwd. */
  | { readonly _tag: 'Project'; readonly cwd?: string; readonly project: string };

/** The mode of a requested Handoff: Implement plan needs its plan file; no mode means Continue. */
type HandoffArgMode = HandoffModeChoice | { readonly mode?: undefined; readonly planFile?: undefined };

export type HandoffArg = HandoffArgMode & {
  readonly background: boolean;
  readonly configValues: ConfigOptionValues;
  readonly location: HandoffLocation;
  /** Replaces the closing instruction of the target's first prompt; defaults to the mode's (User settings) default. */
  readonly seedText?: string;
  readonly sourceLaunchTarget: AgentLaunchTarget;
  readonly sourceSessionId: string;
  readonly targetLaunchTarget: AgentLaunchTarget;
};

export type HandoffSource = {
  readonly launchTarget: AgentLaunchTarget;
  readonly sessionId: string;
};

/** The target delivery failed at `stage` after a successful source turn. */
export class HandoffDeliveryError extends Schema.TaggedError<HandoffDeliveryError>()('HandoffDeliveryError', {
  /** The user cancelled the target's turn. */
  cancelled: Schema.optionalKey(Schema.Boolean),
  detail: RequestErrorDetail,
  message: Schema.String,
  stage: Schema.Literals(['unavailable', 'create', 'configure', 'prompt', 'interrupted']),
}) {}

const isCancelledTurn = (error: unknown): boolean => error instanceof HandoffError && error.cancelled === true;

/** Re-type any failure of a delivery step as a {@link HandoffDeliveryError} at `stage`; an interrupt stays one. */
const atStage =
  (stage: HandoffFailureStage) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, HandoffDeliveryError, R> =>
    effect.pipe(
      Effect.catchCause(cause =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause as Cause.Cause<never>)
          : Effect.fail(
              new HandoffDeliveryError({
                ...(isCancelledTurn(Cause.squash(cause)) ? { cancelled: true } : {}),
                detail: Redacted.make(describeError(Cause.squash(cause))),
                message: 'Handoff target delivery failed',
                stage,
              }),
            ),
      ),
    );

/** The Workstream that owns `source` right now, whether or not the feature is on. */
const currentWorkstreamOf = (registry: AtomRegistry.AtomRegistry, source: HandoffSource) =>
  registry
    .get(workstreamsAtom)
    .find(ws => ws.sessions.some(m => m.launchTarget === source.launchTarget && m.sessionId === source.sessionId));

/** Select `target` as its first prompt is sent, only while the user still views the source. */
const selectTargetIfViewing = (registry: AtomRegistry.AtomRegistry, source: HandoffSource, targetSessionId: string) =>
  Effect.suspend(() => {
    const selected = registry.get(selectedAtom);
    return selected?._tag === 'Session' && selected.sessionId === source.sessionId
      ? select(registry, { _tag: 'Session', sessionId: targetSessionId }).pipe(Effect.ignore)
      : Effect.void;
  });

/**
 * Records the **Handoff lineage** on both sessions' History rows: the target is `handoffFrom` the source, the source is
 * `handoffTo` the target. App-written, so it holds whichever Agent either session runs on; the persister stores it.
 */
const recordHandoffLineage = (
  registry: AtomRegistry.AtomRegistry,
  {
    mode,
    source,
    target,
    toolCallId,
  }: {
    readonly mode: HandoffMode;
    readonly source: HandoffSource;
    readonly target: HandoffSource;
    /** The source's `submit_handoff` call that produced the document; absent when none was found (e.g. Implement plan). */
    readonly toolCallId: string | undefined;
  },
) => {
  // The two sides live in different launch targets' files, so they are written by two independent persister flushes: a
  // crash between them leaves one side linked. Accepted pre-alpha; the link renders either way ("Unavailable session").
  const applyTo = (
    launchTarget: AgentLaunchTarget,
    sessionId: string,
    stamp: (entry: HistoryEntry) => HistoryEntry,
  ): boolean =>
    modifyHarnessSnapshot(registry, launchTarget, current => {
      const found = current.sessionHistory.some(entry => entry.sessionId === sessionId);
      return [
        found,
        found
          ? {
              ...current,
              sessionHistory: current.sessionHistory.map(entry =>
                entry.sessionId === sessionId ? stamp(entry) : entry,
              ),
            }
          : current,
      ];
    });
  const targetLinked = applyTo(target.launchTarget, target.sessionId, entry =>
    withHandoffFrom(entry, { ...source, mode }),
  );
  const sourceLinked = applyTo(source.launchTarget, source.sessionId, entry =>
    withHandoffTo(entry, { ...target, mode, ...(toolCallId === undefined ? {} : { toolCallId }) }),
  );
  // A row missing from History (e.g. dropped by a scope change mid-turn) leaves that side unlinked: say so, don't fail
  // a Handoff that already delivered.
  return !targetLinked || !sourceLinked
    ? Effect.logWarning('Handoff lineage not recorded on every side').pipe(
        Effect.annotateLogs({ targetLinked, sourceLinked }),
      )
    : Effect.void;
};

/**
 * Create the target, configure it and send it the document. Needs nothing from the source session, so a retry runs it
 * again with the saved `delivery` while the source does other work.
 */
export const deliverHandoff = Effect.fn('deliverHandoff')(function* (
  registry: AtomRegistry.AtomRegistry,
  source: HandoffSource,
  document: Redacted.Redacted,
  delivery: HandoffDelivery,
) {
  const { targetLaunchTarget } = delivery;
  if (!isUsablePhase(registry.get(backendHarnessSnapshotAtom(targetLaunchTarget)).phase)) {
    return yield* new HandoffDeliveryError({
      message: 'The target agent is not available right now',
      stage: 'unavailable',
    });
  }

  const created = yield* createSession(targetLaunchTarget, delivery.cwd, {
    additionalDirectories: delivery.additionalDirectories,
  }).pipe(atStage('create'));
  const { cwd, result } = created;
  // The workspace file is never sent to the Agent, so the created session does not echo it: carry it over here, with
  // the edited marker (the user's list must not be replaced by the file's folders on a later activation).
  const directories = normalizeSessionDirectories({
    ...created.directories,
    ...(delivery.directoriesEdited ? { directoriesEdited: true as const } : {}),
    ...(delivery.workspaceFile === undefined ? {} : { workspaceFile: delivery.workspaceFile }),
  });
  const { sessionId: targetSessionId } = result;
  // The same entry `addCreatedSession` upserts below, built once so tracking stamps the Project on that exact row.
  const targetRow = historyEntryFromNew(result, cwd, directories);
  if (targetRow === undefined) {
    return yield* new HandoffDeliveryError({
      message: 'The target agent returned an unusable session',
      stage: 'create',
    });
  }

  // The target Session is in the map before its Config diffs, so each response folds into it. It stays there, tracked
  // and visible, whatever fails next.
  updateHarnessSnapshot(registry, targetLaunchTarget, current =>
    addCreatedSession(current, { cwd, directories, result }),
  );
  const target = { launchTarget: targetLaunchTarget, sessionId: targetSessionId };
  // The target belongs to the destination Project the user picked, else it inherits the source's Project and Workstream.
  yield* trackSession(registry, targetLaunchTarget, targetRow, {
    origin: 'handoff',
    ...(delivery.projectId === undefined ? { inheritFrom: source } : { projectId: delivery.projectId }),
  });
  // Record every tracked target, including attempts that fail before configuration or delivery.
  yield* recordHandoffLineage(registry, {
    mode: delivery.mode,
    source,
    target,
    toolCallId: delivery.markerToolCallId,
  });
  yield* recordSessionLinkBestEffort({
    from: source,
    to: target,
    kind: 'handoff',
    handoffMode: delivery.mode,
    ...(delivery.markerToolCallId === undefined ? {} : { toolCallId: delivery.markerToolCallId }),
  });
  yield* ensureWorkspaceProject(registry, cwd);
  // The target is owned from creation, so it sits with its siblings even when a later step fails. The source's
  // Workstream is resolved now, every attempt (a retry too): it may have moved or been orphaned since. A failed write
  // fails the delivery (the target stays tracked) so a retry can adopt again.
  const owner = currentWorkstreamOf(registry, source);
  if (owner !== undefined) {
    yield* adoptIntoWorkstream(registry, owner.id, {
      launchTarget: targetLaunchTarget,
      sessionId: targetSessionId,
    }).pipe(atStage('create'));
  }

  const configured = yield* configureNewSession(registry, target, delivery.configValues).pipe(atStage('configure'));
  if (configured.stoppedEarly) {
    return yield* new HandoffDeliveryError({
      message: 'The target session could not be configured',
      stage: 'configure',
    });
  }

  yield* handoffPrompt(
    registry,
    targetLaunchTarget,
    targetSessionId,
    delivery.mode === 'implement_plan'
      ? buildPlanSeedPrompt(delivery.planFile, delivery.seedText)
      : buildTargetHandoffSeedPrompt(Redacted.value(document), delivery.seedText),
    {
      limitCompletes: true,
      onDispatched: Effect.suspend(() => {
        // From here on the target is an ordinary running session: other sessions can Send again.
        registry.set(handoffInProgressAtom, false);
        return delivery.background ? Effect.void : selectTargetIfViewing(registry, source, targetSessionId);
      }),
    },
  ).pipe(atStage('prompt'));

  yield* captureEvent(handoffCompleted(targetLaunchTarget, delivery.mode));
  yield* Effect.logInfo('Handoff complete').pipe(
    Effect.annotateLogs({ [HANDOFF_SOURCE_SESSION_ID]: source.sessionId }),
    annotateSessionLogs(targetLaunchTarget, targetSessionId),
  );
});

/**
 * One delivery attempt with its bookkeeping: the document and choices are saved first (so a cancel or failure keeps
 * them), then cleared on success (which offers to archive the source) or updated with the failure. A late failure does
 * not fail the action: the source session shows it, and an Attention event tells a user who is elsewhere.
 */
const runDelivery = Effect.fnUntraced(function* (
  registry: AtomRegistry.AtomRegistry,
  source: HandoffSource,
  sourceRecord: { readonly projectId?: string },
  document: Redacted.Redacted,
  delivery: HandoffDelivery,
  previous: HandoffFailure | undefined,
) {
  const key = handoffSourceKey(source.launchTarget, source.sessionId);
  const failure0: HandoffFailure = previous ?? {
    message: 'The Handoff was cancelled before it finished',
    stage: 'create',
  };
  updateHandoffSource(registry, key, current => ({
    archiveOffer: current?.archiveOffer ?? false,
    pending: { delivery, document, failure: failure0, retrying: true },
    ...(sourceRecord.projectId === undefined ? {} : { projectId: sourceRecord.projectId }),
  }));
  yield* deliverHandoff(registry, source, document, delivery).pipe(
    Effect.onExit(exit =>
      Effect.gen(function* () {
        if (exit._tag === 'Success') {
          updateHandoffSource(registry, key, current =>
            current === undefined ? undefined : { ...current, archiveOffer: true, pending: undefined },
          );
          return;
        }
        const failed = exit.cause;
        const error = Cause.hasInterruptsOnly(failed) ? undefined : Cause.squash(failed);
        const failure: HandoffFailure =
          error instanceof HandoffDeliveryError
            ? { message: error.detail === undefined ? error.message : Redacted.value(error.detail), stage: error.stage }
            : error === undefined
              ? failure0
              : { message: describeError(error), stage: 'prompt' };
        updateHandoffSource(registry, key, current =>
          current?.pending === undefined
            ? current
            : { ...current, pending: { ...current.pending, failure, retrying: false } },
        );
        if (error !== undefined && !(error instanceof HandoffDeliveryError && error.cancelled === true)) {
          const selected = registry.get(selectedAtom);
          if (!(selected?._tag === 'Session' && selected.sessionId === source.sessionId)) {
            yield* notifySessionAttention(
              currentUserSettings(registry),
              registry.get(backendHarnessSnapshotAtom(source.launchTarget)),
              source.launchTarget,
              source.sessionId,
              { kind: 'handoff-failed' },
            );
          }
        }
      }),
    ),
    Effect.catchTag('HandoffDeliveryError', () =>
      Effect.logWarning('Handoff target delivery failed; saved for retry').pipe(
        annotateSessionLogs(source.launchTarget, source.sessionId),
      ),
    ),
  );
});

export const createHandoffAtoms = (runtime: HostRuntimeBag) => {
  const { atomRuntime } = runtime;

  /** Both locks, check-and-set: one Handoff or retry at a time. */
  const acquire = (get: Atom.FnContext) =>
    get.registry.get(handoffRunningAtom)
      ? Effect.fail(new HandoffError({ message: 'Another Handoff is already running' }))
      : Effect.sync(() => {
          get.set(handoffRunningAtom, true);
          get.set(handoffInProgressAtom, true);
        });
  const release = (get: Atom.FnContext) =>
    Effect.sync(() => {
      get.set(handoffRunningAtom, false);
      get.set(handoffInProgressAtom, false);
    });

  const startHandoff = Effect.fnUntraced(function* (get: Atom.FnContext, arg: HandoffArg) {
    yield* Effect.annotateCurrentSpan(sessionAttributes(arg.sourceLaunchTarget, arg.sourceSessionId));
    yield* Effect.logInfo('Handoff started').pipe(
      Effect.annotateLogs({ [HANDOFF_TARGET_LAUNCH_TARGET]: arg.targetLaunchTarget }),
      annotateSessionLogs(arg.sourceLaunchTarget, arg.sourceSessionId),
    );
    const source = { launchTarget: arg.sourceLaunchTarget, sessionId: arg.sourceSessionId };
    const { entry: sourceEntry, session: sourceSession } = sourceSessionRecords(
      get,
      arg.sourceLaunchTarget,
      arg.sourceSessionId,
    );
    if (sourceEntry === undefined) {
      return yield* new HandoffError({ message: 'Source session cwd not found on history' });
    }
    const mode = arg.mode ?? 'continue';
    const settings = currentUserSettings(get.registry);
    const sourceGuidance = effectiveSourceGuidance(settings, mode);
    // The trust boundary: the type already ties a plan file to Implement plan, but callers can still pass a blank one.
    const planFile = arg.planFile?.trim();
    if (mode === 'implement_plan' && (planFile === undefined || planFile === '')) {
      return yield* new HandoffError({ message: 'Choose the plan file to implement' });
    }
    const seedText = arg.seedText ?? effectiveSeedText(settings, mode);
    const modeFields: HandoffModeChoice & { readonly seedText: string } =
      mode === 'implement_plan' ? { mode, planFile: planFile ?? '', seedText } : { mode, seedText };
    // Only a mode that prompts the source needs the hub (for `submit_handoff`).
    const unavailable =
      sourceGuidance === undefined || get(hubSessionModeAtom)
        ? undefined
        : currentHubUnavailableReason(arg.sourceLaunchTarget, arg.sourceSessionId);
    if (unavailable !== undefined) {
      return yield* new HandoffError({ message: `Handoff is unavailable: ${unavailable}` });
    }

    // Resolve where the target goes now, so an unusable Project fails before the source agent spends a turn.
    const sourceLocation = resolveHandoffSource(sourceSession, sourceEntry);
    const { location } = arg;
    const delivery: HandoffDelivery =
      location._tag === 'Project'
        ? yield* requireProjectReady(get.registry, location.project).pipe(
            Effect.mapError(error => new HandoffError({ message: error.message })),
            Effect.map(project => ({
              additionalDirectories: project.additionalDirectories,
              background: arg.background,
              configValues: arg.configValues,
              cwd: location.cwd ?? project.cwd,
              directoriesEdited: false,
              projectId: location.project,
              ...modeFields,
              targetLaunchTarget: arg.targetLaunchTarget,
              workspaceFile: project.workspaceFile,
            })),
          )
        : {
            ...handoffTargetDirectories(sourceLocation, location.additionalDirectories),
            background: arg.background,
            configValues: arg.configValues,
            cwd: sourceLocation.cwd,
            ...modeFields,
            targetLaunchTarget: arg.targetLaunchTarget,
            workspaceFile: sourceLocation.workspaceFile,
          };

    if (get(hubSessionModeAtom)) {
      const input = {
        ...source,
        ...modeFields,
        background: delivery.background,
        config: delivery.configValues,
        cwd: delivery.cwd,
        target: delivery.targetLaunchTarget,
        ...(delivery.additionalDirectories === undefined
          ? {}
          : { additionalDirectories: delivery.additionalDirectories }),
        ...(delivery.projectId === undefined ? {} : { projectId: delivery.projectId }),
        ...(delivery.workspaceFile === undefined ? {} : { workspaceFile: delivery.workspaceFile }),
      };
      yield* runHubAction(get.registry, { op: 'startHandoff', input });
      updateHandoffSource(get.registry, handoffSourceKey(source.launchTarget, source.sessionId), state => ({
        ...state,
        archiveOffer: true,
        ...(sourceEntry.projectId === undefined ? {} : { projectId: sourceEntry.projectId }),
      }));
      yield* captureEvent(handoffCompleted(arg.targetLaunchTarget, mode));
      return;
    }

    // Source handoff prompt is the only hard gate: failure means no target session. Only a `submit_handoff` call
    // made during this turn counts, and only when the turn itself ended well; a turn that fails, is cancelled or ends
    // without one fails (no text fallback), even if the document arrived first.
    // Implement plan never prompts the source: it has no document, only the plan file.
    const document =
      sourceGuidance === undefined
        ? ''
        : yield* Effect.scoped(
            Effect.gen(function* () {
              const submitted = yield* expectHandoff(arg.sourceLaunchTarget, arg.sourceSessionId);
              yield* handoffSourcePrompt(
                get.registry,
                arg.sourceLaunchTarget,
                arg.sourceSessionId,
                buildSourceHandoffPrompt(sourceGuidance),
              );
              if (!(yield* Deferred.isDone(submitted))) {
                return yield* new HandoffError({ message: 'The source agent never called submit_handoff' });
              }
              return yield* Deferred.await(submitted);
            }),
          );

    // The marker of this very Handoff: the latest accepted `submit_handoff` call carrying this document (an earlier
    // Handoff with an identical document is an older call). Nothing for Implement plan, which has no document.
    const markerToolCallId =
      document === ''
        ? undefined
        : sourceSessionRecords(get, arg.sourceLaunchTarget, arg.sourceSessionId).session?.transcript.items.findLast(
            (item): item is Extract<ChatItem, { kind: 'tool_call' }> =>
              item.kind === 'tool_call' && item.handoffAccepted === true && item.handoffDocument === document,
          )?.toolCallId;
    // The new document replaces any saved retry of an earlier Handoff on this source (the user confirmed).
    yield* runDelivery(
      get.registry,
      source,
      sourceEntry.projectId === undefined ? {} : { projectId: sourceEntry.projectId },
      Redacted.make(document),
      markerToolCallId === undefined ? delivery : { ...delivery, markerToolCallId },
      undefined,
    );
  });

  const handoffSessionAtomFn = atomRuntime
    .fn(
      Effect.fn('handoffSessionAtomFn', { root: true })(function* (arg: HandoffArg, get: Atom.FnContext) {
        // A new Handoff needs the setting; one already running (or a retry of its saved delivery) is not stopped by it.
        if (!get.registry.get(appOrchestratedAgentsEnabledAtom)) {
          return yield* new HandoffError({ message: 'Handoff is disabled in Settings.' });
        }
        // Shared action boundary: a stale picker selection must not hand off to a disabled / switching provider.
        const blocked = requireLaunchTargetUsable(get, arg.targetLaunchTarget);
        if (blocked !== undefined) {
          return yield* blocked;
        }
        yield* acquire(get);
        return yield* startHandoff(get, arg).pipe(
          Effect.tapError(error => Effect.logError('Handoff failed', error)),
          Effect.ensuring(release(get)),
        );
      }),
    )
    .pipe(Atom.keepAlive);

  const retryHandoffAtomFn = atomRuntime
    .fn(
      Effect.fn('retryHandoffAtomFn', { root: true })(function* (arg: HandoffSource, get: Atom.FnContext) {
        if (get(hubSessionModeAtom)) {
          yield* runHubAction(get.registry, { op: 'retryHandoff', input: arg });
          updateHandoffSource(get.registry, handoffSourceKey(arg.launchTarget, arg.sessionId), state => ({
            ...state,
            archiveOffer: true,
          }));
          return;
        }
        yield* acquire(get);
        return yield* Effect.gen(function* () {
          yield* Effect.annotateCurrentSpan(sessionAttributes(arg.launchTarget, arg.sessionId));
          const state = get.registry.get(handoffSourcesAtom)[handoffSourceKey(arg.launchTarget, arg.sessionId)] as
            | HandoffSourceState
            | undefined;
          if (state?.pending === undefined) {
            return yield* new HandoffError({ message: 'There is no Handoff to retry' });
          }
          const { delivery, document, failure } = state.pending;
          // A retry needs only the target: the source may be busy with its own turn.
          const blocked = requireLaunchTargetUsable(get, delivery.targetLaunchTarget);
          if (blocked !== undefined) {
            yield* Effect.ignore(blocked);
            updateHandoffSource(get.registry, handoffSourceKey(arg.launchTarget, arg.sessionId), current =>
              current?.pending === undefined
                ? current
                : {
                    ...current,
                    pending: {
                      ...current.pending,
                      failure: { message: 'The target agent is not available right now', stage: 'unavailable' },
                    },
                  },
            );
            return;
          }
          yield* Effect.logInfo('Handoff retry started').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
          yield* runDelivery(get.registry, arg, state, document, delivery, failure);
        }).pipe(Effect.ensuring(release(get)));
      }),
    )
    .pipe(Atom.keepAlive);

  return { handoffSessionAtomFn, retryHandoffAtomFn };
};
