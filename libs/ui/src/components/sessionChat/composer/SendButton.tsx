import type { FC } from 'react';

import type { MidTurnSend } from '../../../atoms/userSettings/userSettings.atoms.ts';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
import { SendButtonView } from './SendButtonView.tsx';
import type { SendButtonMode } from './SendButtonView.tsx';

/**
 * The primary button (the Composer action). While the Composer action is Steer, a small outlined button for the other
 * Mid-turn send (Queue or Steer) sits to its left. `onSubmitDraft` (Enter, editor submit, the other-mode button)
 * performs only Send or Steering, never Prompt turn cancel (desktop ADR-0018). Prompt turn cancel happens only when
 * the Composer action is CancelTurn: this button's CancelTurn arm (type="button", calls `onCancelPrompt`) and the
 * Composer form's onSubmit, which routes CancelTurn to the same callback.
 */
export const SendButton: FC<{
  readonly onCancelPrompt: () => void;
  readonly onSubmitDraft: (mode?: MidTurnSend) => void;
}> = ({ onCancelPrompt, onSubmitDraft }) => {
  const { composer } = useSessionChatSurface();
  const { action, midTurnSend } = composer;

  const mode: SendButtonMode =
    action._tag === 'CancelTurn'
      ? 'cancel'
      : action._tag === 'Steer'
        ? 'steer'
        : action._tag === 'Send'
          ? 'send'
          : action.reason === 'PendingClientRequest' || action.reason === 'SendPending'
            ? 'sendPending'
            : 'sendDisabled';

  return (
    <SendButtonView
      midTurnSend={midTurnSend}
      mode={mode}
      onCancelPrompt={onCancelPrompt}
      onSubmitDraft={onSubmitDraft}
    />
  );
};
