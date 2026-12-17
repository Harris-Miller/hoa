import type { FC, ReactNode } from 'react';

import { Button } from '#ui/button';
import { Checkbox } from '#ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';
import { Label } from '#ui/label';

/** Presentational startup Providers modal: the caller supplies the provider rows (and any trailing row) as children. */
export const ProvidersStartupDialogView: FC<{
  readonly children: ReactNode;
  readonly onContinue: () => void;
  readonly onShowOnStartupChange: (next: boolean) => void;
  readonly showOnStartup: boolean;
}> = ({ children, onContinue, onShowOnStartupChange, showOnStartup }) => (
  <Dialog
    onOpenChange={next => {
      if (!next) onContinue();
    }}
    open
  >
    <DialogContent showCloseButton={false} size="xl">
      <DialogHeader>
        <DialogTitle>Providers</DialogTitle>
        <DialogDescription>
          Enable the providers you want. Missing runtimes are downloaded on request.
        </DialogDescription>
      </DialogHeader>
      <div className="divide-y rounded-lg border">{children}</div>
      <DialogFooter className="sm:justify-between">
        <Label className="font-normal">
          <Checkbox
            checked={!showOnStartup}
            onCheckedChange={checked => {
              onShowOnStartupChange(!checked);
            }}
          />
          Don&apos;t show me again
        </Label>
        <Button onClick={onContinue}>Continue</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);
