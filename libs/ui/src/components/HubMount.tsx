import { useAtomMount, useAtomValue } from '@effect/atom-react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { FC } from 'react';

import { hubAtom } from '../atoms/boundHarnessAtoms.ts';
import { hubAvailabilityAtom } from '../atoms/hub.atoms.ts';
import { requestHubRetry } from '../host/hubConnection.ts';

/**
 * Connects to the hub for the app's lifetime. The hub owns HOA's state (Projects, Tracked sessions, Pins, Workstreams), so
 * HOA does not work without it: while it is unavailable a blocking "HOA state unavailable" screen names the specific
 * reason (Node missing or too old, the port taken, a startup code, a connect failure) and offers Retry. There is no offline
 * cache and no read-only fallback; the screen goes away by itself once the hub is reachable.
 */
export const HubMount: FC = () => {
  useAtomMount(hubAtom);
  const availability = useAtomValue(hubAvailabilityAtom);
  if (availability._tag !== 'unavailable') {
    return null;
  }
  return (
    <Dialog fullWidth maxWidth="sm" open>
      <DialogTitle>HOA state unavailable</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography>
            HOA keeps your Projects, sessions, pins and Workstreams in a database owned by its hub, and the hub is not
            available, so HOA cannot continue.
          </Typography>
          <Alert severity="error">{availability.reason}</Alert>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'flex-start', pb: 2, px: 3 }}>
        <Button onClick={requestHubRetry} variant="contained">
          Retry
        </Button>
      </DialogActions>
    </Dialog>
  );
};
