/**
 * The human message for a hub that bound its port but could not open its database. The hub reports only a closed code (its
 * `/health` is unauthenticated, so never a path or message); the client builds the text from the code and the paths it
 * already knows.
 */
import { buildTarget } from '@lib/context-services';
import type { BuildTarget } from '@lib/context-services';
import { homeDisplayPath } from '@lib/hoa-home';
import { PRODUCTION_DATABASE_FILE } from '@lib/orchestration/protocol';
import type { StartupCode } from '@lib/orchestration/protocol';

/** The published "Recover HOA state" guide (`apps/website/content/guide/recover-state.md`), deployed to GitHub Pages. */
const RECOVERY_DOCS = 'https://harris-miller.github.io/hoa/guide/recover-state';

/** What the blocking "HOA state unavailable" screen says for a startup code, and what the user can do about it. */
export const startupMessage = (code: StartupCode, target: BuildTarget = buildTarget): string => {
  const home = homeDisplayPath(target);
  const database = `${home}/${PRODUCTION_DATABASE_FILE}`;
  switch (code) {
    case 'schema-too-new': {
      return 'The HOA database was written by a newer HOA than this one. Update this app, or close the newer HOA windows.';
    }
    case 'database-damaged': {
      return `The HOA database ${database} (and its -wal and -shm files) is damaged. HOA does not replace it. Restore ${home}/sql-backups/hoa.backup.sqlite using the recovery steps at ${RECOVERY_DOCS}, then retry.`;
    }
    case 'database-in-use': {
      return `Another HOA hub is already using ${database}. Close the other HOA versions and retry.`;
    }
    case 'database-missing-backup-exists': {
      return `${database} is missing, but a backup exists in ${home}/sql-backups/. HOA will not start empty over it. Restore the backup using the recovery steps at ${RECOVERY_DOCS}, or delete the backup to start fresh, then retry.`;
    }
    case 'migration-failed': {
      return `A database migration failed. A copy of the database from before it is in ${home}/sql-backups/ (pre-migration-v<N>.sqlite).`;
    }
    case 'database-incomplete': {
      return `${database} is incomplete: its first start never finished. Investigate it, then retry.`;
    }
    case 'settings-unavailable': {
      return `HOA could not prepare ${home}/settings.json. Check that the file contains valid settings and that HOA can read and write it, then retry.`;
    }
    case 'home-unwritable': {
      return `HOA cannot write to ${home}. Check its permissions and free disk space, then retry.`;
    }
    case 'database-unavailable': {
      return `HOA could not open ${database} for an unexpected reason. The database is not known to be damaged, so do not restore a backup. Check the HOA logs, then retry.`;
    }
  }
};
