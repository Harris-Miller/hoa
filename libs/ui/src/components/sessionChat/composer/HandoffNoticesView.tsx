import type { FC } from 'react';

import { Alert, AlertDescription, AlertTitle } from '#ui/alert';
import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

import type { HandoffFailureStage } from '../../../atoms/handoffState.atoms.ts';

const STAGE_LABEL: Readonly<Record<HandoffFailureStage, string>> = {
  configure: 'Configuring the new session failed',
  create: 'Creating the new session failed',
  interrupted: 'The Handoff was interrupted',
  prompt: 'Sending the handoff to the new session failed',
  unavailable: 'The target agent is not available',
};

export type HandoffFailureNotice = {
  /** Saved handoff document, shown on request. */
  readonly document: string;
  /** Agent-reported detail; may be empty. */
  readonly detail: string;
  readonly onRequestDismiss: () => void;
  readonly onRetry: () => void;
  readonly onToggleDocument: () => void;
  readonly retrying: boolean;
  /** Retry is blocked while retrying or another Handoff runs. */
  readonly retryDisabled: boolean;
  readonly showDocument: boolean;
  readonly stage: HandoffFailureStage;
};

export type HandoffArchiveOffer = {
  readonly onArchive: () => void;
  readonly onDismiss: () => void;
};

/** The confirm-discard dialog; present (even closed-state absent) only while confirming. */
export type HandoffDismissConfirm = {
  readonly onDiscard: () => void;
  readonly onKeepIt: () => void;
};

/** Failed-delivery notice, the post-Handoff archive offer and the confirm-discard dialog of the source session. */
export const HandoffNoticesView: FC<{
  readonly archiveOffer?: HandoffArchiveOffer;
  /** Set while the discard confirmation is open. */
  readonly dismissConfirm?: HandoffDismissConfirm;
  readonly failure?: HandoffFailureNotice;
}> = ({ archiveOffer, dismissConfirm, failure }) => (
  <div className="mb-2 flex flex-col gap-2">
    {failure === undefined ? null : (
      <Alert className="bg-transparent" variant="destructive">
        <AlertTitle>Handoff failed</AlertTitle>
        <AlertDescription>
          {STAGE_LABEL[failure.stage]}
          {failure.detail.length > 0 ? `: ${failure.detail}` : ''}. The handoff document is saved for retry.
        </AlertDescription>
        <div className="mt-2 flex gap-2">
          <Button disabled={failure.retryDisabled} onClick={failure.onRetry} size="sm">
            {failure.retrying ? 'Retrying…' : 'Retry handoff'}
          </Button>
          <Button onClick={failure.onToggleDocument} size="sm" variant="ghost">
            {failure.showDocument ? 'Hide document' : 'View document'}
          </Button>
          <Button disabled={failure.retrying} onClick={failure.onRequestDismiss} size="sm" variant="ghost">
            Dismiss
          </Button>
        </div>
        {failure.showDocument ? (
          <pre className="m-0 mt-2 font-sans text-xs whitespace-pre-wrap text-foreground">{failure.document}</pre>
        ) : null}
      </Alert>
    )}
    {archiveOffer === undefined ? null : (
      <Alert className="flex items-center gap-2" role="status">
        <span className="flex-1">Handoff complete. Archive this source session?</span>
        <Button onClick={archiveOffer.onArchive} size="sm">
          Archive
        </Button>
        <Button onClick={archiveOffer.onDismiss} size="sm" variant="ghost">
          Dismiss
        </Button>
      </Alert>
    )}
    <Dialog
      onOpenChange={next => {
        if (!next) dismissConfirm?.onKeepIt();
      }}
      open={dismissConfirm !== undefined}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Discard the saved Handoff?</DialogTitle>
          <DialogDescription>The saved handoff document is deleted and can no longer be retried.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={dismissConfirm?.onKeepIt} variant="outline">
            Keep it
          </Button>
          <Button onClick={dismissConfirm?.onDiscard} variant="destructive">
            Discard
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
);
