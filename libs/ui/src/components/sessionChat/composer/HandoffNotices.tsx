import { RegistryContext, useAtomSet, useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Typography from '@mui/material/Typography';
import { Redacted } from 'effect';
import { useContext, useState } from 'react';
import type { FC } from 'react';

import { archiveSessionAtomFn, retryHandoffAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import {
  clearArchiveOffer,
  clearHandoffPending,
  handoffRunningAtom,
  handoffSourceAtom,
  handoffSourceKey,
} from '../../../atoms/handoffState.atoms.ts';
import type { HandoffFailureStage } from '../../../atoms/handoffState.atoms.ts';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';

const STAGE_LABEL: Readonly<Record<HandoffFailureStage, string>> = {
  configure: 'Configuring the new session failed',
  create: 'Creating the new session failed',
  interrupted: 'The Handoff was interrupted',
  prompt: 'Sending the handoff to the new session failed',
  unavailable: 'The target agent is not available',
};

/**
 * The source session's Handoff notices: the failed delivery (document saved, Retry, View document, confirmed Dismiss)
 * and, after a completed Handoff, the offer to archive the source.
 */
export const HandoffNotices: FC = () => {
  const { onClientError, selectedLaunchTarget, selectedSessionId } = useSessionChatSurface();
  const registry = useContext(RegistryContext);
  const key =
    selectedLaunchTarget === undefined || selectedSessionId === undefined
      ? ''
      : handoffSourceKey(selectedLaunchTarget, selectedSessionId);
  const state = useAtomValue(handoffSourceAtom(key));
  const running = useAtomValue(handoffRunningAtom);
  const retry = useAtomSet(retryHandoffAtomFn, { mode: 'promise' });
  const archive = useAtomSet(archiveSessionAtomFn, { mode: 'promise' });
  const [showDocument, setShowDocument] = useState(false);
  const [confirmingDismiss, setConfirmingDismiss] = useState(false);

  if (state === undefined || selectedLaunchTarget === undefined || selectedSessionId === undefined) {
    return null;
  }
  const { pending } = state;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mb: 1 }}>
      {pending === undefined ? null : (
        <Box
          role="alert"
          sx={{ border: 1, borderColor: 'error.main', borderRadius: 1, color: 'text.primary', p: 1.25 }}
        >
          <Typography sx={{ fontWeight: 600 }} variant="body2">
            Handoff failed
          </Typography>
          <Typography variant="body2">
            {STAGE_LABEL[pending.failure.stage]}
            {pending.failure.message.length > 0 ? `: ${pending.failure.message}` : ''}. The handoff document is saved
            for retry.
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
            <Button
              disabled={pending.retrying || running}
              onClick={() => {
                retry({ launchTarget: selectedLaunchTarget, sessionId: selectedSessionId }).catch(onClientError);
              }}
              size="small"
              variant="contained"
            >
              {pending.retrying ? 'Retrying…' : 'Retry handoff'}
            </Button>
            <Button
              onClick={() => {
                setShowDocument(shown => !shown);
              }}
              size="small"
            >
              {showDocument ? 'Hide document' : 'View document'}
            </Button>
            <Button
              disabled={pending.retrying}
              onClick={() => {
                setConfirmingDismiss(true);
              }}
              size="small"
            >
              Dismiss
            </Button>
          </Box>
          {showDocument ? (
            <Typography component="pre" sx={{ m: 0, mt: 1, whiteSpace: 'pre-wrap' }} variant="body2">
              {Redacted.value(pending.document)}
            </Typography>
          ) : null}
        </Box>
      )}
      {state.archiveOffer ? (
        <Box
          role="status"
          sx={{
            alignItems: 'center',
            border: 1,
            borderColor: 'divider',
            borderRadius: 1,
            display: 'flex',
            gap: 1,
            p: 1.25,
          }}
        >
          <Typography sx={{ flex: 1 }} variant="body2">
            Handoff complete. Archive this source session?
          </Typography>
          <Button
            onClick={() => {
              // The offer stays if archiving fails, so the user can try again.
              archive({ launchTarget: selectedLaunchTarget, sessionId: selectedSessionId })
                .then(() => {
                  clearArchiveOffer(registry, selectedLaunchTarget, selectedSessionId);
                })
                .catch(onClientError);
            }}
            size="small"
            variant="contained"
          >
            Archive
          </Button>
          <Button
            onClick={() => {
              clearArchiveOffer(registry, selectedLaunchTarget, selectedSessionId);
            }}
            size="small"
          >
            Dismiss
          </Button>
        </Box>
      ) : null}
      {confirmingDismiss ? (
        <Dialog
          onClose={() => {
            setConfirmingDismiss(false);
          }}
          open
        >
          <DialogTitle>Discard the saved Handoff?</DialogTitle>
          <DialogContent>
            <DialogContentText>The saved handoff document is deleted and can no longer be retried.</DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button
              onClick={() => {
                setConfirmingDismiss(false);
              }}
            >
              Keep it
            </Button>
            <Button
              color="error"
              onClick={() => {
                setConfirmingDismiss(false);
                clearHandoffPending(registry, selectedLaunchTarget, selectedSessionId);
              }}
            >
              Discard
            </Button>
          </DialogActions>
        </Dialog>
      ) : null}
    </Box>
  );
};
