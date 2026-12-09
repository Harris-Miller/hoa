import { useAtomValue } from '@effect/atom-react';
import Alert from '@mui/material/Alert';
import Snackbar from '@mui/material/Snackbar';
import type { FC } from 'react';

import { recoveryBackupFailingAtom } from '../atoms/recoveryBackup.atoms.ts';

/**
 * The hub could not refresh its recovery backup (`~/.hoa/sql-backups/hoa.backup.sqlite`): the last good copy is kept but it
 * is out of date. It clears by itself when a later copy succeeds, so it has no dismiss action (nothing to track).
 */
export const RecoveryBackupWarning: FC = () => {
  const failing = useAtomValue(recoveryBackupFailingAtom);
  if (!failing) return null;
  return (
    <Snackbar anchorOrigin={{ horizontal: 'center', vertical: 'bottom' }} open>
      <Alert severity="warning" variant="filled">
        HOA could not refresh its recovery backup. The last good copy is kept, but it is out of date. Check the HOA logs
        and free disk space.
      </Alert>
    </Snackbar>
  );
};
