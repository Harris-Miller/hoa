/**
 * The Composer action, decided once (glossary: Composer action; desktop ADR-0018, ui ADR-0007).
 *
 * - {@link turnAction}: the rule for one Session. The Prompt turn and every client-request begin consult it, so the
 *   Harness refuses whatever the Composer would not offer.
 *   Background follow-up (a native Subagent still running after the turn ended) with an empty draft offers `CancelTurn`.
 * - {@link composerGates}: the Composer's view over the Selected target. For a Session it is {@link turnAction} plus
 *   the Handoff lock; the Virtual arm adds readiness, the Lifecycle lock and Send pending. It can only be stricter
 *   than {@link turnAction}, never laxer.
 */
import type { AcpBootstrapPhase, SessionSnapshot } from './acpSessionBootstrap.ts';
import { isRewindPending } from './acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { hasPendingInteraction } from './pendingInteractions.ts';

export type ComposerUnavailableReason =
  | 'Empty'
  | 'Locked'
  | 'NotActive'
  | 'NotReady'
  | 'PendingClientRequest'
  | 'PendingInteraction'
  | 'SendPending';

export type ComposerAction =
  | { readonly _tag: 'CancelTurn' }
  | { readonly _tag: 'Send' }
  | { readonly _tag: 'Steer' }
  | { readonly _tag: 'Unavailable'; readonly reason: ComposerUnavailableReason };

export type TurnActionInput = {
  /** Background follow-up on this Session ({@link hasBackgroundActivity}): offers Prompt turn cancel with no turn. */
  readonly backgroundActive: boolean;
  readonly hasContent: boolean;
  readonly steeringSupported: boolean;
};

const unavailable = (reason: ComposerUnavailableReason): ComposerAction => ({ _tag: 'Unavailable', reason });

/** What submitting a draft into `session` does right now. */
export const turnAction = (
  session: SessionSnapshot | undefined,
  { backgroundActive, hasContent, steeringSupported }: TurnActionInput,
): ComposerAction => {
  if (session?.pendingClientRequest === 'prompt') {
    const steeringAvailable =
      session.status === 'active' &&
      session.pendingCloses === undefined &&
      steeringSupported &&
      session.promptCancelRequested !== true &&
      !hasPendingInteraction(session) &&
      hasContent;
    return steeringAvailable ? { _tag: 'Steer' } : { _tag: 'CancelTurn' };
  }
  if (session?.pendingClientRequest !== undefined || session?.pendingCloses !== undefined) {
    return unavailable('PendingClientRequest');
  }
  if (session?.status !== 'active') {
    return unavailable('NotActive');
  }
  if (hasPendingInteraction(session)) {
    // Like in-turn, Stop stays offered with an empty draft: Prompt turn cancel resolves the Pending interaction.
    return backgroundActive && !hasContent ? { _tag: 'CancelTurn' } : unavailable('PendingInteraction');
  }
  if (hasContent) {
    return { _tag: 'Send' };
  }
  return backgroundActive ? { _tag: 'CancelTurn' } : unavailable('Empty');
};

/** The Selected target as the Composer sees it. Nothing Selected is the Session arm with no session. */
export type ComposerSubject =
  | {
      readonly _tag: 'Session';
      readonly backgroundActive: boolean;
      readonly handoffInProgress: boolean;
      readonly hasContent: boolean;
      readonly session: SessionSnapshot | undefined;
      readonly steeringSupported: boolean;
    }
  | {
      readonly _tag: 'Virtual';
      readonly cwd: string | undefined;
      readonly handoffInProgress: boolean;
      readonly hasContent: boolean;
      readonly launchTarget: AgentLaunchTarget | undefined;
      /** Lifecycle lock held (Materialize). */
      readonly materializing: boolean;
      /** Phase of the Virtual launch target's provider; `undefined` with no launch target. */
      readonly providerPhase: AcpBootstrapPhase | undefined;
      readonly sendPending: boolean;
    };

export type ComposerGates = {
  readonly action: ComposerAction;
  /** Draft text and attachments are editable (Draft during turn stays editable). */
  readonly canEdit: boolean;
  /** Config, provider and split-menu controls are enabled. */
  readonly controlsEnabled: boolean;
  /** A Handoff runs, or (Virtual) the Lifecycle lock is held. */
  readonly locked: boolean;
};

export const composerGates = (subject: ComposerSubject): ComposerGates => {
  if (subject._tag === 'Virtual') {
    const locked = subject.handoffInProgress || subject.materializing;
    const ready = subject.launchTarget !== undefined && subject.cwd !== undefined && subject.providerPhase !== 'error';
    const action: ComposerAction = subject.sendPending
      ? unavailable('SendPending')
      : locked
        ? unavailable('Locked')
        : !ready
          ? unavailable('NotReady')
          : subject.hasContent
            ? { _tag: 'Send' }
            : unavailable('Empty');
    return { action, canEdit: !locked && !subject.sendPending, controlsEnabled: !locked, locked };
  }
  const { backgroundActive, handoffInProgress: locked, session, steeringSupported } = subject;
  const action = turnAction(session, subject);
  return {
    // Steering and Prompt turn cancel stay available during a Handoff; only a new Send is locked out.
    action: action._tag === 'Send' && locked ? unavailable('Locked') : action,
    canEdit: session?.status === 'active' && !isRewindPending(session) && !locked,
    controlsEnabled:
      !locked && turnAction(session, { backgroundActive, hasContent: true, steeringSupported })._tag === 'Send',
    locked,
  };
};
