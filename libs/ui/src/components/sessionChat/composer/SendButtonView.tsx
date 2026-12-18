import { ArrowUp, ListEnd, Square } from 'lucide-react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Spinner } from '#ui/spinner';

import type { MidTurnSend } from '../../../atoms/userSettings/userSettings.atoms.ts';

/** The Send button's icon and label for each mid-turn send; the other-mode button shows the same ones. */
const MID_TURN_SEND_ICON = { queue: ListEnd, steer: ArrowUp } as const;
const MID_TURN_SEND_LABEL = { queue: 'Queue', steer: 'Steer' } as const;

/** What the primary button does: send (enabled or not), wait on a pending request, steer, or cancel the turn. */
export type SendButtonMode = 'cancel' | 'send' | 'sendDisabled' | 'sendPending' | 'steer';

export const SendButtonView: FC<{
  readonly midTurnSend: MidTurnSend;
  readonly mode: SendButtonMode;
  readonly onCancelPrompt: () => void;
  readonly onSubmitDraft: (mode?: MidTurnSend) => void;
}> = ({ midTurnSend, mode, onCancelPrompt, onSubmitDraft }) => {
  const label =
    mode === 'cancel'
      ? 'Prompt turn cancel'
      : mode === 'steer'
        ? MID_TURN_SEND_LABEL[midTurnSend]
        : mode === 'sendPending'
          ? 'Pending client request'
          : 'Send';
  const otherMidTurnSend = midTurnSend === 'queue' ? 'steer' : 'queue';
  const OtherIcon = MID_TURN_SEND_ICON[otherMidTurnSend];
  const PrimaryIcon = mode === 'cancel' ? Square : mode === 'steer' ? MID_TURN_SEND_ICON[midTurnSend] : ArrowUp;

  return (
    <>
      {mode === 'steer' ? (
        <Button
          onClick={() => {
            onSubmitDraft(otherMidTurnSend);
          }}
          size="sm"
          variant="outline"
        >
          <OtherIcon aria-hidden />
          {MID_TURN_SEND_LABEL[otherMidTurnSend]}
        </Button>
      ) : null}
      <Button
        aria-label={label}
        disabled={mode === 'sendDisabled' || mode === 'sendPending'}
        onClick={
          mode === 'cancel'
            ? event => {
                event.preventDefault();
                onCancelPrompt();
              }
            : undefined
        }
        size="icon"
        title={label}
        type={mode === 'cancel' ? 'button' : 'submit'}
      >
        {mode === 'sendPending' ? <Spinner aria-hidden /> : <PrimaryIcon aria-hidden />}
      </Button>
    </>
  );
};
