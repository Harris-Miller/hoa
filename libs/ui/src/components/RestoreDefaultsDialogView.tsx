import type { FC } from 'react';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

/** Confirm dialog for resetting app preferences to its product default. */
export const RestoreDefaultsDialogView: FC<{
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly open: boolean;
}> = ({ onCancel, onConfirm, open }) => (
  <Dialog
    onOpenChange={next => {
      if (!next) onCancel();
    }}
    open={open}
  >
    <DialogContent showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>Reset all preferences to defaults?</DialogTitle>
        <DialogDescription>
          This resets app preferences in every window. Provider enablement and Hub ports are preserved.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button onClick={onCancel} variant="outline">
          Cancel
        </Button>
        <Button onClick={onConfirm} variant="destructive">
          Restore defaults
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);
