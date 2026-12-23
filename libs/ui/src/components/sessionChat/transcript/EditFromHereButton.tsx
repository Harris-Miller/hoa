import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { Pencil } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';
import { toast } from 'sonner';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

import { editFromHereAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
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
  const [confirming, setConfirming] = useState(false);
  if (cursorId === undefined || active === undefined) return null;
  const { launchTarget, sessionId } = active;
  return (
    <>
      <FocusableTooltipButton
        aria-label="Edit from here"
        className={MESSAGE_ACTION_REVEAL_CLASS}
        onClick={() => {
          setConfirming(true);
        }}
        size="icon-xs"
        tooltip="Edit from here"
        variant="ghost"
      >
        <Pencil aria-hidden />
      </FocusableTooltipButton>
      <Dialog
        onOpenChange={next => {
          if (!next) setConfirming(false);
        }}
        open={confirming}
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
                setConfirming(false);
              }}
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirming(false);
                editFromHere({ cursorId, itemId, launchTarget, sessionId }).catch((error: unknown) => {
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
