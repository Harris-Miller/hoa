import { useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import { useState } from 'react';
import type { FC } from 'react';

import { backendHarnessSnapshotAtom } from '../../../atoms/backendState.atoms.ts';
import { resolveSessionDirectories } from '../../../host/sessionDirectories.ts';
import { AdditionalDirectoriesDialog } from '../../AdditionalDirectoriesDialog.tsx';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';

/** Confirms a Fork and lets the user change the new session's Additional directories first (the source is not changed). */
export const ForkDialog: FC<{ readonly onClose: () => void }> = ({ onClose }) => {
  const { onClientError, requestFork, selectedLaunchTarget, selectedSession } = useSessionChatSurface();
  const snapshot = useAtomValue(backendHarnessSnapshotAtom(selectedLaunchTarget ?? 'codex-acp'));
  const entry = snapshot.sessionHistory.find(row => row.sessionId === selectedSession?.sessionId);
  const inherited = resolveSessionDirectories(selectedSession, entry).additionalDirectories ?? [];
  const [directories, setDirectories] = useState<readonly string[] | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const shown = directories ?? inherited;
  const canEdit = snapshot.agentCapabilities.sessionAdditionalDirectories;

  return (
    <Dialog fullWidth maxWidth="xs" onClose={onClose} open>
      <DialogTitle>Fork session</DialogTitle>
      <DialogContent>
        <DialogContentText>Start a new session from this conversation.</DialogContentText>
        {canEdit ? (
          <Box sx={{ mt: 1.5 }}>
            <Button
              onClick={() => {
                setEditing(true);
              }}
              size="small"
              sx={{ textTransform: 'none' }}
            >
              {shown.length === 0 ? '+ directories' : `+${String(shown.length)} directories`}
            </Button>
            <DialogContentText component="span" sx={{ fontSize: 12, ml: 0.5 }}>
              For the new session only
            </DialogContentText>
          </Box>
        ) : null}
        {editing ? (
          <AdditionalDirectoriesDialog
            description="Directories the agent may use besides the first folder, for the forked session only. The source session is not changed."
            initial={shown}
            onClose={() => {
              setEditing(false);
            }}
            onSave={next => {
              setDirectories([...next]);
            }}
            title="Additional directories"
          />
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          onClick={() => {
            onClose();
            requestFork(canEdit ? directories : undefined)?.catch(onClientError);
          }}
          variant="contained"
        >
          Fork
        </Button>
      </DialogActions>
    </Dialog>
  );
};
