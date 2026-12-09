/**
 * Blocking bootstrap gate. VS Code: require a global Node >= 22.16 and npm. Desktop: the same probe runs on the Bundled
 * Node, so a failure means HOA's own Node cannot start (reinstall, no fallback). Cannot be dismissed; Retry re-runs it.
 */
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useCallback, useState } from 'react';
import type { FC, ReactNode } from 'react';

import {
  checkNodePrerequisite,
  describeToolStatus,
  isNodePrerequisiteMet,
  MIN_NODE_VERSION_LABEL,
} from '../host/nodePrerequisite.ts';
import type { NodePrerequisite } from '../host/nodePrerequisite.ts';
import { hostRuntime } from '../hostRuntime.ts';
import { GateProgress, useStartupTask } from './startupGateParts.tsx';
import { useOpenExternalUrl } from './useOpenExternalUrl.ts';

export const NODE_DOWNLOAD_URL = 'https://nodejs.org/en/download';

type GatePhase =
  | { readonly _tag: 'checking' }
  | { readonly _tag: 'failed'; readonly result: NodePrerequisite }
  | { readonly _tag: 'ready' };

export const NodePrerequisiteGate: FC<{
  readonly children: ReactNode;
  readonly host: 'desktop' | 'vscode';
  /** The host's way to quit when the Bundled Node cannot start. */
  readonly onExit: () => void;
}> = ({ children, host, onExit }) => {
  const [phase, setPhase] = useState<GatePhase>({ _tag: 'checking' });

  const probe = useCallback(async () => {
    setPhase({ _tag: 'checking' });
    const result = await hostRuntime.runPromise(checkNodePrerequisite());
    setPhase(isNodePrerequisiteMet(result) ? { _tag: 'ready' } : { _tag: 'failed', result });
  }, []);

  useStartupTask(probe, [probe]);

  const { error: openError, open: openDownload } = useOpenExternalUrl(NODE_DOWNLOAD_URL);

  if (phase._tag === 'ready') {
    return children;
  }
  if (phase._tag === 'checking') {
    return <GateProgress label={host === 'desktop' ? 'Starting HOA…' : 'Checking for Node.js…'} />;
  }

  if (host === 'desktop') {
    return (
      <Dialog fullWidth maxWidth="sm" open>
        <DialogTitle>HOA&apos;s built-in Node failed to start</DialogTitle>
        <DialogContent>
          <Typography>
            HOA ships its own Node and cannot run without it. Reinstall HOA to repair the installation.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ gap: 1, justifyContent: 'flex-start', pb: 2, px: 3 }}>
          <Button
            onClick={() => {
              probe().catch(() => undefined);
            }}
            variant="contained"
          >
            Retry
          </Button>
          <Button onClick={onExit} variant="outlined">
            Quit
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog fullWidth maxWidth="sm" open>
      <DialogTitle>Node.js required</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography>
            This application requires Node &gt;= {MIN_NODE_VERSION_LABEL} and npm to be installed. Install them, then
            retry.
          </Typography>
          <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 2 }}>
            <Typography component="li" variant="body2">
              {describeToolStatus('node', phase.result.node)}
            </Typography>
            <Typography component="li" variant="body2">
              {describeToolStatus('npm', phase.result.npm)}
            </Typography>
          </Stack>
          {openError === undefined ? null : <Alert severity="error">{openError}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ gap: 1, justifyContent: 'flex-start', pb: 2, px: 3 }}>
        <Button
          onClick={() => {
            openDownload().catch(() => undefined);
          }}
          variant="contained"
        >
          Download Node.js
        </Button>
        <Button
          onClick={() => {
            probe().catch(() => undefined);
          }}
          variant="outlined"
        >
          Retry
        </Button>
      </DialogActions>
    </Dialog>
  );
};
