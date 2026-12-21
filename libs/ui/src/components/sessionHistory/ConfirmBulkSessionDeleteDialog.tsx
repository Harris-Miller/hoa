import type { FC } from 'react';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

/** One confirmation for deleting `count` checked sessions; `count` is 0 while closed. */
export const ConfirmBulkSessionDeleteDialog: FC<{
  readonly count: number;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}> = ({ count, onCancel, onConfirm }) => {
  const noun = count === 1 ? 'session' : 'sessions';
  return (
    <Dialog
      onOpenChange={open => {
        if (!open) onCancel();
      }}
      open={count > 0}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            Delete {count} {noun}?
          </DialogTitle>
          <DialogDescription>
            This will permanently delete {count} {noun}. This action cannot be undone. Where the agent cannot delete
            sessions, the transcript stays on the agent and the session is only removed from this app.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={onCancel} variant="outline">
            Cancel
          </Button>
          <Button onClick={onConfirm} variant="destructive">
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
