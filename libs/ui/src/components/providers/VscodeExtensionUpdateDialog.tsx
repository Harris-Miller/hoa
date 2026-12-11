/** Launch-time dialog offering the bundled VS Code extension when the installed version differs. Independent of "Show Providers on startup". */
import { useAtomSet, useAtomValue } from '@effect/atom-react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import type { FC } from 'react';

import { installVscodeExtensionAtomFn, skippedExtensionVersionAtom } from '../../atoms/boundHarnessAtoms.ts';
import { compareExtensionVersions, shouldOfferExtensionUpdate } from '../../host/vscodeExtension.ts';
import {
  failureMessage,
  ManualInstallSteps,
  RELOAD_WINDOW_NOTE,
  useVscodeExtensionAvailability,
} from './vscodeExtensionShared.tsx';

/** Once an update starts, the dialog owns what it shows: a refreshed availability must not close it mid-flow. */
type Update =
  | { readonly _tag: 'Idle' }
  | { readonly _tag: 'Done' | 'Running'; readonly comparison: string; readonly version: string }
  | {
      readonly _tag: 'Failed';
      readonly comparison: string;
      readonly message: string;
      readonly path: string;
      readonly version: string;
    };

/** Relates the bundled version to the installed one; says only "differs from" when the order is unknown. */
const describeComparison = (bundled: string, installed: string | undefined): string => {
  if (installed === undefined) {
    return '';
  }
  const order = compareExtensionVersions(bundled, installed);
  const relation =
    order === 'bundled-newer' ? 'newer than' : order === 'bundled-older' ? 'older than' : 'different from';
  return `, ${relation} the v${installed} installed in VS Code`;
};

export const VscodeExtensionUpdateDialog: FC = () => {
  const availability = useVscodeExtensionAvailability();
  const skipped = useAtomValue(skippedExtensionVersionAtom);
  const skip = useAtomSet(skippedExtensionVersionAtom);
  const install = useAtomSet(installVscodeExtensionAtomFn, { mode: 'promise' });
  const [update, setUpdate] = useState<Update>({ _tag: 'Idle' });
  const [open, setOpen] = useState(true);

  const offered =
    availability._tag === 'Ready' &&
    shouldOfferExtensionUpdate(availability.state, availability.bundled.version, skipped);
  if (!open || !(offered || update._tag !== 'Idle')) {
    return null;
  }
  const version =
    update._tag === 'Idle' ? (availability._tag === 'Ready' ? availability.bundled.version : '') : update.version;
  const comparison =
    update._tag === 'Idle'
      ? availability._tag === 'Ready'
        ? describeComparison(availability.bundled.version, availability.installed)
        : ''
      : update.comparison;
  const running = update._tag === 'Running';
  const close = () => {
    setOpen(false);
  };
  const runUpdate = () => {
    if (availability._tag !== 'Ready') {
      return;
    }
    const { path, version: nextVersion } = availability.bundled;
    const snapshot = describeComparison(nextVersion, availability.installed);
    setUpdate({ _tag: 'Running', comparison: snapshot, version: nextVersion });
    install(undefined).then(
      () => {
        setUpdate({ _tag: 'Done', comparison: snapshot, version: nextVersion });
      },
      (error: unknown) => {
        setUpdate({ _tag: 'Failed', comparison: snapshot, message: failureMessage(error), path, version: nextVersion });
      },
    );
  };

  return (
    <Dialog onClose={running ? undefined : close} open>
      <DialogTitle>Install the bundled VS Code extension?</DialogTitle>
      <DialogContent>
        <Typography>
          HOA v{version} bundles VS Code extension v{version}
          {comparison}.
        </Typography>
        {update._tag === 'Done' ? (
          <Alert severity="success" sx={{ mt: 2 }}>
            Installed v{version}. {RELOAD_WINDOW_NOTE}
          </Alert>
        ) : null}
        {update._tag === 'Failed' ? (
          <>
            <Alert severity="error" sx={{ mt: 2, whiteSpace: 'pre-wrap' }}>
              {update.message}
            </Alert>
            <ManualInstallSteps path={update.path} />
          </>
        ) : null}
      </DialogContent>
      <DialogActions>
        {update._tag === 'Done' ? (
          <Button onClick={close} variant="contained">
            Close
          </Button>
        ) : (
          <>
            <Button
              disabled={running}
              onClick={() => {
                skip(version);
                close();
              }}
            >
              Skip this version
            </Button>
            <Button disabled={running} onClick={close}>
              Not now
            </Button>
            <Button disabled={running} onClick={runUpdate} variant="contained">
              Install
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
};
