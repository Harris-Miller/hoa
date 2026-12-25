/**
 * Prompt turn: one prompt from Send to its stop reason (glossary: Prompt turn, Steering, Queued message, Prompt turn cancel,
 * Attention event; desktop ADR-0018 steer, ADR-0020 queue).
 *
 * Interface:
 * - {@link sendPromptTurn}: start a Prompt turn and run it to its stop reason.
 * - {@link steerPromptTurn}: Steering into the in-flight turn; on `promptRequired`, a Send once the ended turn is done.
 * - {@link awaitTurnEnd}: wait for the in-flight turn to be over (the Queued message waits on it).
 * - {@link cancelPromptTurn}: Prompt turn cancel. No-op unless a prompt is in flight or a Background follow-up runs.
 *
 * Invariants:
 * 1. Atomic start. A Send begins only if the Composer action rule decides Send (and Bootstrap is usable), in the same
 *    snapshot write that sets the Pending client request and appends the user message stamped `startedAt`. A refused
 *    Send fails with {@link ComposerActionUnavailable} and leaves the snapshot unchanged.
 * 2. One end. Success, Request error, failure or interrupt: one write clears the Pending client request and Prompt turn
 *    cancel and stamps `endedAt` on that turn's user message (a Request error joins the transcript in that same write).
 *    A Session dropped mid-turn stays dropped.
 * 3. Soft-cancel. A `session/prompt` failure after Prompt turn cancel succeeds as `{ stopReason: 'cancelled' }`, even if
 *    the Agent's answer was a Request error.
 * 4. Attention. Exactly one turn-end Attention event (fire-and-forget) for a stop reason other than `cancelled`; none on
 *    failure or a Request error, unless the caller is the Harness running a Spawned subagent session, which has no
 *    turn-ended Attention (native children never had one).
 * 5. Steering. Only when the Composer action rule decides Steer (and Bootstrap is usable). `injected` appends a Steering user message (no turn
 *    timing) and leaves the Pending client request alone. Any other outcome waits (bounded, no polling) until the
 *    Session has no Pending client request, then runs a full Send; on timeout it fails with
 *    {@link ComposerActionUnavailable} and appends nothing.
 * 6. Cancel. Only while a prompt is in flight: resolves the current Pending interactions as cancelled (clearing only
 *    those), sets Prompt turn cancel, marks non-finished tool calls cancelled, then sends `session/cancel`.
 *    An accepted turn still awaiting dispatch ends locally if it was cancelled.
 * 7. Same turn for every caller: Composer Send, the Virtual first Send, the Steer fallback and Handoff all start turns
 *    only through {@link sendPromptTurn}.
 *
 * Request error. The Agent answering `session/prompt` (or `_session/steering`) with a JSON-RPC error response is a valid
 * outcome, not a failure: a turn ends as `{ _tag: 'Rejected' }` with the Request error in the Session's transcript;
 * Steering fails with {@link SteeringRejected} (nothing injected, so the caller can put the draft back).
 *
 * Error modes: {@link ComposerActionUnavailable} (refused, or the Steer fallback timed out); {@link SteeringRejected};
 * `ImageAttachmentRejected` (prompt blocks); `BackendNotConnected` and other RPC errors. After a turn has begun, its
 * user message stays; the Steer fallback wraps any other failure of its Send in {@link SteerFallbackTurnFailed} so
 * callers can tell it apart.
 */
import type { AcpError, ContentBlock, SessionFailure, StopReason } from '@lib/effect-acp';
import { Clock, Effect, Exit, Option, Schema, Stream } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import { sessionAttributes, STEERING_OUTCOME } from '../telemetryKeys.ts';
import type { SharedComposerDraft } from './acpSessionBootstrap.ts';
import type { AgentLaunchTarget, SessionRef } from './agentLaunchTarget.ts';
import { sessionFailureOf } from './airMeta.ts';
import type { ComposerAction } from './composerAction.ts';
import { ImageAttachmentRejected } from './composerImageAttachment.ts';
import type { ComposerImageAttachment } from './composerImageAttachment.ts';
import { promptBlocksFromComposerDraft } from './draftToContentBlocks.ts';
import { backendHarnessSnapshotAtom, modifyHarnessSnapshot, updateHarnessSnapshot } from './harnessSnapshot.ts';
import {
  appendRequestError,
  appendSteeredMessage,
  applySessionFailure,
  beginPromptTurn,
  clearCancelledInteractions,
  endPromptTurn,
  requestPromptCancel,
  sessionTurnAction,
} from './harnessStateTransitions.ts';
import { elicitationsOf, permissionsOf } from './pendingInteractions.ts';
import { reportRequestError } from './reportRequestError.ts';
import { acpErrorOfCause } from './requestError.ts';
import { cancelSession, sendPrompt, steerSession } from './sessionRpc.ts';
import { annotateSessionLogs } from './sessionTelemetry.ts';
import type { UserMessageImageRef } from './sessionUpdateReducer.ts';
import { sessionHasLiveWork } from './subagent.ts';

type Registry = AtomRegistry.AtomRegistry;

/** A Send or Steering was refused because the Composer action rule does not decide that action right now. */
export class ComposerActionUnavailable extends Schema.TaggedError<ComposerActionUnavailable>()(
  'ComposerActionUnavailable',
  { message: Schema.String },
) {}

/** The Steer fallback's Send failed for a reason other than a refusal: its turn may have begun (user message stays). */
export class SteerFallbackTurnFailed extends Schema.TaggedError<SteerFallbackTurnFailed>()('SteerFallbackTurnFailed', {
  cause: Schema.Defect(),
}) {}

/** The Agent's refusal of a `_session/steering` message: it is in the Session's chat, and was not injected. */
export class SteeringRejected extends Schema.TaggedError<SteeringRejected>()('SteeringRejected', {
  message: Schema.String,
}) {}

/** How a started Prompt turn ended: the Agent's stop reason, or its error response (the Request error is in the chat). */
export type PromptTurnResult =
  | { readonly _tag: 'Ended'; readonly failure?: SessionFailure; readonly stopReason: StopReason }
  | { readonly _tag: 'Rejected'; readonly error: AcpError };

export class SharedDraftUnavailable extends Schema.TaggedError<SharedDraftUnavailable>()('SharedDraftUnavailable', {
  alreadyAccepted: Schema.Boolean,
}) {}

export const hasAcceptedSend = (
  draft: SharedComposerDraft | undefined,
  draftVersion: number,
  commandId: string,
): boolean =>
  draft?.accepted?.has(draftVersion) === true ||
  [...(draft?.accepted?.values() ?? [])].some(receipt => receipt.commandId === commandId);

export type PromptTurnInput = {
  readonly acceptance?: { readonly commandId: string; readonly draftVersion: number };
  readonly fromQueue?: boolean;
  readonly beforeSteer?: Effect.Effect<void, SharedDraftUnavailable>;
  /** Checked in the writer after preflight, for work tied to a Session attachment. */
  readonly canBegin?: () => boolean;
  readonly attachments?: readonly ComposerImageAttachment[];
  readonly launchTarget: AgentLaunchTarget;
  /** `false` only for a Spawned subagent session's turn: no turn-ended Attention event (default on). */
  readonly notifyTurnEnd?: false;
  /** Acknowledge the accepted content while the Agent request may still be waiting to dispatch. */
  readonly onAccepted?: Effect.Effect<void>;
  /**
   * Runs when the accepted Send is ready to go to the Agent. Handoff selects its target here so the user sees the
   * first prompt go out rather than waiting for the whole turn.
   */
  readonly onDispatched?: Effect.Effect<void>;
  readonly sessionId: string;
  readonly text: string;
  /** `true` only for a prompt the user sent from the Composer: captures `prompt_sent` (never Handoff or subagent prompts). */
  readonly trackAnalytics?: true;
};

/** What a hook may know about a turn: never the prompt's text or attachments. */
export type PromptTurnMeta = {
  readonly attachmentCount: number;
  readonly launchTarget: AgentLaunchTarget;
  readonly sessionId: string;
  readonly trackAnalytics?: true;
};

const metaOf = ({ attachments, launchTarget, sessionId, trackAnalytics }: PromptTurnInput): PromptTurnMeta => ({
  attachmentCount: attachments?.length ?? 0,
  launchTarget,
  sessionId,
  ...(trackAnalytics === undefined ? {} : { trackAnalytics }),
});

/** Window-owned effects of a turn. Each runs where the turn reaches that point. */
export type PromptTurnHooks<R> = {
  /** The Harness accepted the Send, before the Agent answers. */
  readonly onAccepted: (registry: Registry, turn: PromptTurnMeta) => Effect.Effect<void, never, R>;
  /** Work that must complete after acceptance is acknowledged and before the ACP request is sent. */
  readonly beforeDispatch?: (registry: Registry, turn: PromptTurnMeta) => Effect.Effect<void, never, R>;
  /** The turn ended, after the snapshot write. */
  readonly onEnded: (registry: Registry, turn: PromptTurnMeta) => Effect.Effect<void, never, R>;
  /** A Steering message joined the in-flight turn. */
  readonly onSteered: (registry: Registry, turn: PromptTurnMeta) => Effect.Effect<void, never, R>;
  /** The turn-end Attention event. */
  readonly onTurnEndAttention: (
    registry: Registry,
    target: SessionRef,
    stopReason: StopReason,
  ) => Effect.Effect<unknown, never, R>;
};

/** Whether a turn ending with this stop reason is an Attention event. */
export const isAttentionStopReason = (stopReason: StopReason): boolean => stopReason !== 'cancelled';

/** How long the Steer fallback waits for the ended turn's `session/prompt` response. */
const ENDED_TURN_TIMEOUT = '5 seconds';

const slimImageRefsFromAttachments = (
  attachments: readonly ComposerImageAttachment[],
  pathAsReference = false,
): readonly UserMessageImageRef[] =>
  attachments.map(attachment => ({
    mimeType: attachment.mimeType,
    name: attachment.name,
    ...(!pathAsReference || attachment.uri === undefined ? { previewDataUrl: attachment.previewDataUrl } : {}),
    ...(attachment.uri === undefined ? {} : { uri: attachment.uri }),
  }));

const refusal = (verb: 'Sending' | 'Steering', action: ComposerAction) =>
  new ComposerActionUnavailable({
    message: `${verb} is not available for this session right now (${action._tag === 'Unavailable' ? action.reason : action._tag})`,
  });

const snapshotOf = (registry: Registry, launchTarget: AgentLaunchTarget) =>
  registry.get(backendHarnessSnapshotAtom(launchTarget));

/** A session's entry in a snapshot's `sessions`, if any. */
export const sessionById = <S>(sessions: Readonly<Record<string, S>>, sessionId: string): S | undefined =>
  sessionId in sessions ? sessions[sessionId] : undefined;

/** The session's entry in its launch target's snapshot, if any. */
export const sessionIn = (registry: Registry, launchTarget: AgentLaunchTarget, sessionId: string) =>
  sessionById(snapshotOf(registry, launchTarget).sessions, sessionId);

/** Prompt blocks → `session/prompt` → soft-cancel → turn-end Attention event. */
const runPrompt = Effect.fnUntraced(function* <R>(
  hooks: PromptTurnHooks<R>,
  registry: Registry,
  {
    attachments,
    launchTarget,
    sessionId,
    text,
  }: Required<
    Omit<
      PromptTurnInput,
      | 'acceptance'
      | 'beforeSteer'
      | 'canBegin'
      | 'fromQueue'
      | 'notifyTurnEnd'
      | 'onAccepted'
      | 'onDispatched'
      | 'trackAnalytics'
    >
  >,
  notifyTurnEnd: boolean,
  canDispatch: () => boolean,
  onDispatched: PromptTurnInput['onDispatched'],
  prepared?: readonly ContentBlock[],
) {
  const prompt =
    prepared ??
    (yield* promptBlocksFromComposerDraft(text, {
      attachments,
      cwd: sessionIn(registry, launchTarget, sessionId)?.cwd,
      agentCapabilities: snapshotOf(registry, launchTarget).agentCapabilities,
    }));

  const exit = yield* Effect.exit(sendPrompt(launchTarget, sessionId, prompt, { canDispatch, onDispatched }));
  if (Exit.isSuccess(exit)) {
    const { stopReason } = exit.value;
    const failure = Option.getOrUndefined(sessionFailureOf(exit.value._meta));
    if (notifyTurnEnd && isAttentionStopReason(stopReason)) {
      yield* Effect.forkDetach(hooks.onTurnEndAttention(registry, { launchTarget, sessionId }, stopReason));
    }
    return {
      _tag: 'Ended',
      ...(failure === undefined ? {} : { failure }),
      stopReason,
    } satisfies PromptTurnResult;
  }
  if (sessionIn(registry, launchTarget, sessionId)?.promptCancelRequested === true) {
    yield* Effect.logDebug('session/prompt error after Prompt turn cancel', exit.cause).pipe(
      annotateSessionLogs(launchTarget, sessionId),
    );
    return { _tag: 'Ended', stopReason: 'cancelled' } satisfies PromptTurnResult;
  }
  const error = acpErrorOfCause(exit.cause);
  return error === undefined
    ? yield* Effect.failCause(exit.cause)
    : ({ _tag: 'Rejected', error } satisfies PromptTurnResult);
});

/** Resolves once `sessionId` is gone, not active, or has no Pending client request (the Prompt turn is over). */
export const awaitTurnEnd = (registry: Registry, launchTarget: AgentLaunchTarget, sessionId: string) =>
  AtomRegistry.toStream(registry, backendHarnessSnapshotAtom(launchTarget)).pipe(
    Stream.filter(
      ({ sessions }) =>
        !(sessionId in sessions) ||
        sessions[sessionId].status !== 'active' ||
        sessions[sessionId].pendingClientRequest === undefined,
    ),
    Stream.runHead,
  );

/** {@link awaitTurnEnd}, failing after {@link ENDED_TURN_TIMEOUT}. */
const awaitNoClientRequest = Effect.fnUntraced(function* (
  registry: Registry,
  launchTarget: AgentLaunchTarget,
  sessionId: string,
) {
  const settled = yield* awaitTurnEnd(registry, launchTarget, sessionId).pipe(Effect.timeoutOption(ENDED_TURN_TIMEOUT));
  if (Option.isNone(settled)) {
    return yield* new ComposerActionUnavailable({
      message: 'Steering is not available: the previous Prompt turn did not finish',
    });
  }
});

/**
 * Prompt turn cancel. No-op unless a prompt is in flight or a Background follow-up runs on that Session; with no turn
 * there is nothing to soft-cancel, so only the Pending interactions and the agent are cancelled.
 */
export const cancelPromptTurn = Effect.fnUntraced(function* (
  registry: Registry,
  { launchTarget, sessionId }: { readonly launchTarget: AgentLaunchTarget; readonly sessionId: string },
) {
  yield* Effect.annotateCurrentSpan(sessionAttributes(launchTarget, sessionId));
  const session = sessionIn(registry, launchTarget, sessionId);
  const inTurn = session?.pendingClientRequest === 'prompt';
  if (session === undefined || !sessionHasLiveWork(snapshotOf(registry, launchTarget), session)) {
    return false;
  }

  // Every Pending interaction shown or waiting now; the writer cancels them on the agent. One raised meanwhile stays answerable.
  const cancelled = { elicitations: elicitationsOf(session), permissions: permissionsOf(session) };
  updateHarnessSnapshot(registry, launchTarget, current =>
    inTurn
      ? requestPromptCancel(current, sessionId, cancelled)
      : clearCancelledInteractions(current, sessionId, cancelled),
  );

  yield* cancelSession(launchTarget, sessionId);
  return true;
});

/** Send and Steer bound to the window's {@link PromptTurnHooks}. */
export const makePromptTurns = <R>(hooks: PromptTurnHooks<R>) => {
  /** Start a Prompt turn and run it to its stop reason. */
  const sendPromptTurn = Effect.fn('sendPromptTurn')(function* (
    registry: Registry,
    input: PromptTurnInput,
    preflight: boolean = input.acceptance !== undefined,
  ) {
    const text = input.text.trim();
    const attachments = input.attachments ?? [];
    const { launchTarget, sessionId } = input;
    const prepared = !preflight
      ? undefined
      : yield* promptBlocksFromComposerDraft(text, {
          attachments,
          cwd: sessionIn(registry, launchTarget, sessionId)?.cwd,
          agentCapabilities: snapshotOf(registry, launchTarget).agentCapabilities,
        });
    const startedAt = yield* Clock.currentTimeMillis;
    yield* Effect.annotateCurrentSpan(sessionAttributes(launchTarget, sessionId));
    // Begin and installing the end run uninterruptibly: no interrupt can land between them (invariant 2).
    return yield* Effect.uninterruptibleMask(restore =>
      Effect.gen(function* () {
        const canBegin = input.canBegin?.() !== false;
        const connection = snapshotOf(registry, launchTarget).initializeResult;
        const begun = modifyHarnessSnapshot<ReturnType<typeof beginPromptTurn> | SharedDraftUnavailable>(
          registry,
          launchTarget,
          current => {
            const { acceptance } = input;
            if (acceptance !== undefined) {
              const draft = current.drafts?.[sessionId];
              const accepted = hasAcceptedSend(draft, acceptance.draftVersion, acceptance.commandId);
              const version = input.fromQueue === true ? draft?.queued?.version : draft?.version;
              if (accepted || version !== acceptance.draftVersion) {
                return [new SharedDraftUnavailable({ alreadyAccepted: accepted }), current];
              }
            }
            if (!canBegin) {
              return [new SharedDraftUnavailable({ alreadyAccepted: false }), current];
            }
            const result = beginPromptTurn(current, sessionId, {
              ...(acceptance === undefined ? {} : { acceptance }),
              ...(input.fromQueue === undefined ? {} : { fromQueue: input.fromQueue }),
              images: slimImageRefsFromAttachments(attachments, preflight),
              startedAt,
              text,
            });
            return [result, result._tag === 'Begun' ? result.snapshot : current];
          },
        );
        if (begun._tag === 'SharedDraftUnavailable') return yield* begun;
        if (begun._tag === 'Refused') {
          return yield* refusal('Sending', begun.action);
        }
        const meta = metaOf(input);
        const ownsTurn = () => {
          const current = snapshotOf(registry, launchTarget);
          const session = current.sessions[sessionId];
          return (
            current.initializeResult === connection &&
            session?.pendingClientRequest === 'prompt' &&
            session.transcript.items.some(item => item.id === begun.turnId)
          );
        };
        return yield* Effect.gen(function* () {
          yield* hooks.onAccepted(registry, meta);
          yield* input.onAccepted ?? Effect.void;
          yield* hooks.beforeDispatch?.(registry, meta) ?? Effect.void;
          return yield* restore(
            runPrompt(
              hooks,
              registry,
              { attachments, launchTarget, sessionId, text },
              input.notifyTurnEnd !== false,
              () => ownsTurn() && sessionIn(registry, launchTarget, sessionId)?.promptCancelRequested !== true,
              input.onDispatched,
              prepared,
            ),
          );
        }).pipe(
          Effect.onExit(exit =>
            Effect.flatMap(Clock.currentTimeMillis, endedAt =>
              Effect.sync(() => {
                if (!ownsTurn()) return;
                const result = Exit.isSuccess(exit) ? exit.value : undefined;
                updateHarnessSnapshot(registry, launchTarget, current => {
                  const ended = endPromptTurn(current, sessionId, begun.turnId, endedAt);
                  if (result?._tag === 'Rejected') {
                    return appendRequestError(ended, sessionId, { error: result.error, method: 'session/prompt' });
                  }
                  return result?.failure === undefined ? ended : applySessionFailure(ended, sessionId, result.failure);
                });
              }).pipe(Effect.andThen(hooks.onEnded(registry, meta))),
            ),
          ),
        );
      }),
    );
  });

  /** Steering into the in-flight Prompt turn; on `promptRequired`, Send once the ended turn has finished. */
  const steerPromptTurn = Effect.fn('steerPromptTurn')(function* (
    registry: Registry,
    input: PromptTurnInput,
    prepareFallbackAttachments?: Effect.Effect<readonly ComposerImageAttachment[], ImageAttachmentRejected>,
  ) {
    const text = input.text.trim();
    const attachments = input.attachments ?? [];
    const { launchTarget, sessionId } = input;
    const snapshot = snapshotOf(registry, launchTarget);
    const session = sessionId in snapshot.sessions ? snapshot.sessions[sessionId] : undefined;
    const action = sessionTurnAction(snapshot, sessionId, {
      hasContent: text.length > 0 || attachments.length > 0,
      steeringSupported: snapshot.agentCapabilities.steeringSupported,
    });
    if (action._tag !== 'Steer' || session === undefined) {
      return yield* refusal('Steering', action);
    }

    yield* Effect.annotateCurrentSpan(sessionAttributes(launchTarget, sessionId));
    const prompt = yield* promptBlocksFromComposerDraft(text, {
      attachments,
      cwd: session.cwd,
      agentCapabilities: snapshot.agentCapabilities,
    });
    yield* input.beforeSteer ?? Effect.void;
    const result = yield* steerSession(launchTarget, sessionId, prompt).pipe(
      reportRequestError(registry, input, '_session/steering'),
    );
    if (result === undefined) {
      return yield* new SteeringRejected({ message: 'The Agent rejected the Steering message' });
    }

    if (result.outcome === 'injected') {
      // A steered message joins the in-flight turn: no turn timing, Pending client request untouched (ADR-0018).
      const images = slimImageRefsFromAttachments(attachments, input.beforeSteer !== undefined);
      updateHarnessSnapshot(registry, launchTarget, current => appendSteeredMessage(current, sessionId, text, images));
      yield* hooks.onSteered(registry, metaOf(input));
      return;
    }
    yield* Effect.logDebug('_session/steering fell back to session/prompt').pipe(
      Effect.annotateLogs({ [STEERING_OUTCOME]: result.outcome }),
    );
    // The ended turn's `session/prompt` response may still be in flight; Send once it has cleared the request.
    yield* awaitNoClientRequest(registry, launchTarget, sessionId);
    const fallback =
      prepareFallbackAttachments === undefined ? input : { ...input, attachments: yield* prepareFallbackAttachments };
    yield* sendPromptTurn(
      registry,
      fallback,
      prepareFallbackAttachments !== undefined || input.acceptance !== undefined,
    ).pipe(
      Effect.mapError(error =>
        error instanceof ComposerActionUnavailable ||
        error instanceof SharedDraftUnavailable ||
        (prepareFallbackAttachments !== undefined && error instanceof ImageAttachmentRejected)
          ? error
          : new SteerFallbackTurnFailed({ cause: error }),
      ),
    );
  });

  return { sendPromptTurn, steerPromptTurn };
};
