import type { FC } from 'react';

import { Alert, AlertDescription, AlertTitle } from '#ui/alert';
import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

export type HandoffFailureNotice = {
  /** Saved handoff document, shown on request. */
  readonly document: string;
  readonly message: string;
  readonly retrying: boolean;
  /** Retry is blocked while retrying or another Handoff runs. */
  readonly retryDisabled: boolean;
  readonly showDocument: boolean;
};

/** Failed-delivery notice, the post-Handoff archive offer and the confirm-discard dialog of the source session. */
export const HandoffNoticesView: FC<{
  readonly archiveOffer: boolean;
  readonly confirmingDismiss: boolean;
  readonly failure?: HandoffFailureNotice;
  readonly onArchive: () => void;
  readonly onDiscard: () => void;
  readonly onDismissOffer: () => void;
  readonly onKeepIt: () => void;
  readonly onRequestDismiss: () => void;
  readonly onRetry: () => void;
  readonly onToggleDocument: () => void;
}> = ({
  archiveOffer,
  confirmingDismiss,
  failure,
  onArchive,
  onDiscard,
  onDismissOffer,
  onKeepIt,
  onRequestDismiss,
  onRetry,
  onToggleDocument,
}) => (
  <div className="mb-2 flex flex-col gap-2">
    {failure === undefined ? null : (
      <Alert className="bg-transparent" variant="destructive">
        <AlertTitle>Handoff failed</AlertTitle>
        <AlertDescription>{failure.message}</AlertDescription>
        <div className="mt-2 flex gap-2">
          <Button disabled={failure.retryDisabled} onClick={onRetry} size="sm">
            {failure.retrying ? 'Retrying…' : 'Retry handoff'}
          </Button>
          <Button onClick={onToggleDocument} size="sm" variant="ghost">
            {failure.showDocument ? 'Hide document' : 'View document'}
          </Button>
          <Button disabled={failure.retrying} onClick={onRequestDismiss} size="sm" variant="ghost">
            Dismiss
          </Button>
        </div>
        {failure.showDocument ? (
          <pre className="m-0 mt-2 font-sans text-xs whitespace-pre-wrap text-foreground">{failure.document}</pre>
        ) : null}
      </Alert>
    )}
    {archiveOffer ? (
      <Alert className="flex items-center gap-2" role="status">
        <span className="flex-1">Handoff complete. Archive this source session?</span>
        <Button onClick={onArchive} size="sm">
          Archive
        </Button>
        <Button onClick={onDismissOffer} size="sm" variant="ghost">
          Dismiss
        </Button>
      </Alert>
    ) : null}
    <Dialog
      onOpenChange={next => {
        if (!next) onKeepIt();
      }}
      open={confirmingDismiss}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Discard the saved Handoff?</DialogTitle>
          <DialogDescription>The saved handoff document is deleted and can no longer be retried.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={onKeepIt} variant="outline">
            Keep it
          </Button>
          <Button onClick={onDiscard} variant="destructive">
            Discard
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
);
