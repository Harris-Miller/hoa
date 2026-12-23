import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { Pencil } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';
import { toast } from 'sonner';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

import { editFromHereAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import type { EditFromHereArg } from '../../../atoms/editFromHere.ts';
import { rewindCursorForItemAtom } from '../../../atoms/messageActions.atoms.ts';
import { selectedActiveSessionAtom } from '../../../atoms/selectedActiveSession.atoms.ts';
import { FocusableTooltipButton } from '../../FocusableTooltipButton.tsx';
import { rewindErrorMessage } from './messageActionError.ts';
import { MESSAGE_ACTION_REVEAL_CLASS } from './messageActionReveal.ts';

/** "Edit from here" on a user message; renders nothing unless the gating atom yields a cursor. Needs a `group/copy` ancestor. */
export const EditFromHereButton: FC<{ readonly itemId: string }> = ({ itemId }) => {
  const cursorId = useAtomValue(rewindCursorForItemAtom(itemId));
  const active = useAtomValue(selectedActiveSessionAtom);
  const editFromHere = useAtomSet(editFromHereAtomFn, { mode: 'promise' });
  // What the dialog asks about, captured when it opens: the live Session or cursor may be replaced while it is open,
  // and `editFromHere` must then refuse rather than rewind to something the user never confirmed.
  const [confirming, setConfirming] = useState<EditFromHereArg>();
  const target =
    cursorId === undefined || active === undefined
      ? undefined
      : { cursorId, itemId, launchTarget: active.launchTarget, sessionId: active.sessionId };
  // The dialog outlives the trigger, so a confirmation that went stale is refused out loud.
  if (target === undefined && confirming === undefined) return null;
  return (
    <>
      {target === undefined ? null : (
        <FocusableTooltipButton
          aria-label="Edit from here"
          className={MESSAGE_ACTION_REVEAL_CLASS}
          onClick={() => {
            setConfirming(target);
          }}
          size="icon-xs"
          tooltip="Edit from here"
          variant="ghost"
        >
          <Pencil aria-hidden />
        </FocusableTooltipButton>
      )}
      <Dialog
        onOpenChange={next => {
          if (!next) setConfirming(undefined);
        }}
        open={confirming !== undefined}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Edit from here</DialogTitle>
            <DialogDescription>
              This message and everything after it will be removed from the transcript, and this message will be
              appended to the Composer.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => {
                setConfirming(undefined);
              }}
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirming(undefined);
                if (confirming === undefined) return;
                editFromHere(confirming).catch((error: unknown) => {
                  toast.error(rewindErrorMessage(error));
                });
              }}
              variant="destructive"
            >
              Rewind
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
