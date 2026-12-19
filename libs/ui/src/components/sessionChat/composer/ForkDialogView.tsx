import type { FC, ReactNode } from 'react';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

/** Presentational Fork confirmation. `children` are nested modals (the directories editor), rendered inside the dialog. */
export const ForkDialogView: FC<{
  readonly children?: ReactNode;
  readonly directoriesLabel: string;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly onEditDirectories: () => void;
}> = ({ children, directoriesLabel, onCancel, onConfirm, onEditDirectories }) => (
  <Dialog
    onOpenChange={next => {
      if (!next) onCancel();
    }}
    open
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
      {children}
    </DialogContent>
  </Dialog>
);
