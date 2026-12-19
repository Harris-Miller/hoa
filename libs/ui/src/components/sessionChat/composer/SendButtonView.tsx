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

type PrimaryButton = {
  readonly Icon: typeof ArrowUp;
  readonly disabled: boolean;
  readonly label: (midTurnSend: MidTurnSend) => string;
};

const PRIMARY_BUTTON: Readonly<Record<SendButtonMode, PrimaryButton>> = {
  cancel: { disabled: false, Icon: Square, label: () => 'Prompt turn cancel' },
  send: { disabled: false, Icon: ArrowUp, label: () => 'Send' },
  sendDisabled: { disabled: true, Icon: ArrowUp, label: () => 'Send' },
  sendPending: { disabled: true, Icon: ArrowUp, label: () => 'Pending client request' },
  steer: { disabled: false, Icon: ArrowUp, label: midTurnSend => MID_TURN_SEND_LABEL[midTurnSend] },
};

export const SendButtonView: FC<{
  readonly midTurnSend: MidTurnSend;
  readonly mode: SendButtonMode;
  readonly onCancelPrompt: () => void;
  readonly onSubmitDraft: (mode?: MidTurnSend) => void;
}> = ({ midTurnSend, mode, onCancelPrompt, onSubmitDraft }) => {
  const primary = PRIMARY_BUTTON[mode];
  const label = primary.label(midTurnSend);
  const otherMidTurnSend = midTurnSend === 'queue' ? 'steer' : 'queue';
  const OtherIcon = MID_TURN_SEND_ICON[otherMidTurnSend];
  const PrimaryIcon = mode === 'steer' ? MID_TURN_SEND_ICON[midTurnSend] : primary.Icon;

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
        disabled={primary.disabled}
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
