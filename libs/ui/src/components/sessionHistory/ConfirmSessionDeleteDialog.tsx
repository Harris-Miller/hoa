import { useAtomSet, useAtomValue } from '@effect/atom-react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Typography from '@mui/material/Typography';
import type { FC } from 'react';

import { backendHarnessSnapshotAtom } from '../../atoms/backendState.atoms.ts';
import { deleteSessionAtomFn } from '../../atoms/boundHarnessAtoms.ts';
import type { UnifiedHistoryEntry } from '../../host/acpSessionBootstrap.ts';
import { FONT_FAMILY_MONO } from '../../theme/tokens.ts';
import { noopClientError } from './noopClientError.ts';
import { truncateSessionId } from './truncateSessionId.ts';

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
    <Dialog onClose={onCancel} open={target !== undefined}>
      <DialogTitle>Delete session?</DialogTitle>
      <DialogContent>
        <DialogContentText>
          This will {agentDeletes ? 'permanently delete' : 'remove'} session{' '}
          <Typography component="span" sx={{ fontFamily: FONT_FAMILY_MONO }}>
            {target !== undefined ? truncateSessionId(target.sessionId) : ''}
          </Typography>
          {agentDeletes
            ? '. This action cannot be undone.'
            : ' from this app. The agent cannot delete sessions, so its transcript stays on the agent.'}
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          color="error"
          onClick={() => {
            if (target === undefined) {
              return;
            }
            const { launchTarget, sessionId } = target;
            onBeforeDelete?.();
            onCancel();
            deleteSession({ launchTarget, sessionId }).catch(onClientError);
          }}
          variant="contained"
        >
          Delete
        </Button>
      </DialogActions>
    </Dialog>
  );
};
