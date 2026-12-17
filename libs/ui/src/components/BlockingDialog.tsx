import type { FC, ReactNode } from 'react';

import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

/**
 * A dialog the user cannot dismiss: startup gates and the hub-unavailable screen block the app until the underlying
 * problem is fixed. Escape, an outside press and a close button are all off; only `actions` move past it.
 */
export const BlockingDialog: FC<{
  readonly actions: ReactNode;
  readonly children: ReactNode;
  readonly title: string;
}> = ({ actions, children, title }) => (
  <Dialog disablePointerDismissal onOpenChange={() => undefined} open>
    <DialogContent showCloseButton={false} size="lg">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-3 text-sm">{children}</div>
      <DialogFooter className="sm:justify-start">{actions}</DialogFooter>
    </DialogContent>
  </Dialog>
);
