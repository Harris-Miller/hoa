import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';
import { toast } from 'sonner';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

import { rewindSessionAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import { rewindCursorForItemAtom } from '../../../atoms/messageActions.atoms.ts';
import { selectedActiveSessionAtom } from '../../../atoms/selectedActiveSession.atoms.ts';
import { FocusableTooltipButton } from '../../FocusableTooltipButton.tsx';
import { rewindErrorMessage } from './messageActionError.ts';

/** "Rewind to here" on a user message; renders nothing unless the gating atom yields a cursor. Needs a `group/copy` ancestor. */
export const RewindButton: FC<{ readonly itemId: string }> = ({ itemId }) => {
  const cursorId = useAtomValue(rewindCursorForItemAtom(itemId));
  const active = useAtomValue(selectedActiveSessionAtom);
  const rewind = useAtomSet(rewindSessionAtomFn, { mode: 'promise' });
  const [confirming, setConfirming] = useState(false);
  if (cursorId === undefined || active === undefined) return null;
  const { launchTarget, sessionId } = active;
  return (
    <>
      <FocusableTooltipButton
        aria-label="Rewind to here"
        className="opacity-0 transition-opacity focus-visible:opacity-100 group-focus-within/copy:opacity-100 group-hover/copy:opacity-100 pointer-coarse:opacity-100"
        onClick={() => {
          setConfirming(true);
        }}
        size="icon-xs"
        tooltip="Rewind to here"
        variant="ghost"
      >
        <Undo2 aria-hidden />
      </FocusableTooltipButton>
      <Dialog
        onOpenChange={next => {
          if (!next) setConfirming(false);
        }}
        open={confirming}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Rewind session</DialogTitle>
            <DialogDescription>
              This message and everything after it will be removed from the session.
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
                rewind({ cursorId, launchTarget, sessionId }).catch((error: unknown) => {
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
