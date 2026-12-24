/**
 * This window's Prompt turns: `@lib/orchestration/harness/promptTurn` bound to Tracked sessions, activity, analytics and
 * Attention events.
 */
import type { Analytics } from '@lib/context-services';
import { makePromptTurns } from '@lib/orchestration/harness/promptTurn';
import type { PromptTurnMeta } from '@lib/orchestration/harness/promptTurn';
import { Effect } from 'effect';

import { promptSent } from '../analytics/catalog.ts';
import { captureEvent } from '../analytics/trackEvent.ts';
import { hubStore } from '../host/hubStore.ts';
import { notifySessionAttention } from '../host/notifyAttention.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { afterTrackedWrites } from './trackedSessions/index.ts';
import { currentUserSettings } from './userSettings/userSettingsDocument.atoms.ts';

export {
  awaitTurnEnd,
  cancelPromptTurn,
  ComposerActionUnavailable,
  sessionById,
  sessionIn,
  SteerFallbackTurnFailed,
  SteeringRejected,
} from '@lib/orchestration/harness/promptTurn';
export type { PromptTurnInput, PromptTurnResult } from '@lib/orchestration/harness/promptTurn';

/** Captured once the Harness accepted the content. Never the text. */
const trackPromptSent = ({ attachmentCount, launchTarget, trackAnalytics }: PromptTurnMeta) =>
  trackAnalytics === true ? captureEvent(promptSent({ attachmentCount, launchTarget })) : Effect.void;

export const { sendPromptTurn, steerPromptTurn } = makePromptTurns<
  Analytics | Effect.Services<ReturnType<typeof notifySessionAttention>>
>({
  onAccepted: (registry, input) =>
    Effect.gen(function* () {
      const { launchTarget, sessionId } = input;
      if (
        registry.get(backendHarnessSnapshotAtom(launchTarget)).sessionHistory.some(row => row.sessionId === sessionId)
      ) {
        yield* afterTrackedWrites(registry, launchTarget);
      }
      yield* hubStore.recordActivity({ launchTarget, sessionId }).pipe(Effect.ignore);
      yield* trackPromptSent(input);
    }),
  onEnded: (_registry, { launchTarget, sessionId }) =>
    hubStore.recordActivity({ launchTarget, sessionId }).pipe(Effect.ignore),
  onSteered: (_registry, input) => trackPromptSent(input),
  onTurnEndAttention: (registry, { launchTarget, sessionId }, stopReason) =>
    notifySessionAttention(
      currentUserSettings(registry),
      registry.get(backendHarnessSnapshotAtom(launchTarget)),
      launchTarget,
      sessionId,
      { kind: 'turn-ended', stopReason },
    ),
});
