import { useAtomValue } from '@effect/atom-react';
import { useEffect } from 'react';
import type { FC } from 'react';
import { toast } from 'sonner';

import { recoveryBackupFailingAtom } from '../atoms/recoveryBackup.atoms.ts';

const TOAST_ID = 'recovery-backup';

/**
 * The hub could not refresh its recovery backup (`sql-backups/hoa.backup.sqlite` in the HOA home): the last good copy is kept but it
 * is out of date. It clears by itself when a later copy succeeds, so it has no dismiss action (nothing to track).
 */
export const RecoveryBackupWarning: FC = () => {
  const failing = useAtomValue(recoveryBackupFailingAtom);
  useEffect(() => {
    if (failing) {
      toast.warning(
        'HOA could not refresh its recovery backup. The last good copy is kept, but it is out of date. Check the HOA logs and free disk space.',
        { closeButton: false, dismissible: false, duration: Infinity, id: TOAST_ID, position: 'bottom-center' },
      );
    } else {
      toast.dismiss(TOAST_ID);
    }
    return () => {
      toast.dismiss(TOAST_ID);
    };
  }, [failing]);
  return null;
};
