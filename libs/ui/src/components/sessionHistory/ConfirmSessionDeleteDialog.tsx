import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

import { backendHarnessSnapshotAtom } from '../../atoms/backendState.atoms.ts';
import { deleteSessionAtomFn } from '../../atoms/boundHarnessAtoms.ts';
import { noopClientError } from './noopClientError.ts';
import { truncateSessionId } from './truncateSessionId.ts';

/** Confirmation for deleting one session; open while `sessionId` is set. */
export const ConfirmSessionDeleteDialogView: FC<{
  /** Whether the agent deletes the transcript (otherwise the session is only removed from this app). */
  readonly agentDeletes: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly sessionId: string | undefined;
}> = ({ agentDeletes, onCancel, onConfirm, sessionId }) => (
  <Dialog
    onOpenChange={open => {
      if (!open) onCancel();
    }}
    open={sessionId !== undefined}
  >
    <DialogContent showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>Delete session?</DialogTitle>
        <DialogDescription>
          This will {agentDeletes ? 'permanently delete' : 'remove'} session{' '}
          <span className="font-mono">{sessionId === undefined ? '' : truncateSessionId(sessionId)}</span>
          {agentDeletes
            ? '. This action cannot be undone.'
            : ' from this app. The agent cannot delete sessions, so its transcript stays on the agent.'}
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

export const ConfirmSessionDeleteDialog: FC<{
  readonly onBeforeDelete?: () => void;
  readonly onCancel: () => void;
  readonly onClientError?: (error: unknown) => void;
  readonly target: undefined | UnifiedHistoryEntry;
}> = ({ onBeforeDelete, onCancel, onClientError = noopClientError, target }) => {
  const deleteSession = useAtomSet(deleteSessionAtomFn, { mode: 'promise' });
  const agentDeletes = useAtomValue(backendHarnessSnapshotAtom(target?.launchTarget ?? 'codex-acp')).agentCapabilities
    .sessionDelete;

  return (
    <ConfirmSessionDeleteDialogView
      agentDeletes={agentDeletes}
      onCancel={onCancel}
      onConfirm={() => {
        if (target === undefined) return;
        const { launchTarget, sessionId } = target;
        onBeforeDelete?.();
        onCancel();
        deleteSession({ launchTarget, sessionId }).catch(onClientError);
      }}
      sessionId={target?.sessionId}
    />
  );
};
