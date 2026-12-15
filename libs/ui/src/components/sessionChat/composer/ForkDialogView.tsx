import type { FC } from 'react';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

/** Presentational Fork confirmation. `open` is false while the nested directories editor is up. */
export const ForkDialogView: FC<{
  readonly directoriesLabel: string;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly onEditDirectories: () => void;
  readonly open: boolean;
}> = ({ directoriesLabel, onCancel, onConfirm, onEditDirectories, open }) => (
  <Dialog
    onOpenChange={next => {
      if (!next) onCancel();
    }}
    open={open}
  >
    <DialogContent className="min-h-0 max-h-[calc(100svh-2rem)] overflow-y-auto" showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>Fork session</DialogTitle>
        <DialogDescription>Start a new session from this conversation.</DialogDescription>
      </DialogHeader>
      <div className="flex items-center gap-1">
        <Button onClick={onEditDirectories} size="sm" variant="ghost">
          {directoriesLabel}
        </Button>
        <span className="text-muted-foreground text-xs">For the new session only</span>
      </div>
      <DialogFooter>
        <Button onClick={onCancel} variant="outline">
          Cancel
        </Button>
        <Button onClick={onConfirm}>Fork</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);
