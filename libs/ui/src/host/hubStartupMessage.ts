/**
 * The human message for a hub that bound its port but could not open its database. The hub reports only a closed code (its
 * `/health` is unauthenticated, so never a path or message); the client builds the text from the code and the paths it
 * already knows.
 */
import { PRODUCTION_DATABASE_FILE } from '@lib/hub/protocol';
import type { StartupCode } from '@lib/hub/protocol';

const HOME = '~/.hoa';

/** The published "Recover HOA state" guide (`apps/website/content/guide/recover-state.md`), deployed to GitHub Pages. */
const RECOVERY_DOCS = 'https://harris-miller.github.io/hoa/guide/recover-state';

const DOCUMENT_FILE = {
  pinned: `${HOME}/providers/<agent>/pinned-sessions.json`,
  projects: `${HOME}/projects.json`,
  tracked: `${HOME}/providers/<agent>/tracked-sessions.json`,
  workstreams: `${HOME}/workstreams.json`,
} as const;

const fileOf = (document: string): string => {
  switch (document) {
    case 'projects': {
      return DOCUMENT_FILE.projects;
    }
    case 'workstreams': {
      return DOCUMENT_FILE.workstreams;
    }
    case 'pinned-sessions': {
      return DOCUMENT_FILE.pinned;
    }
    default: {
      return DOCUMENT_FILE.tracked;
    }
  }
};

/** What the blocking "HOA state unavailable" screen says for a startup code, and what the user can do about it. */
export const startupMessage = (code: StartupCode, databaseFile = PRODUCTION_DATABASE_FILE): string => {
  const database = `${HOME}/${databaseFile}`;
  const branch = databaseFile !== PRODUCTION_DATABASE_FILE;
  switch (code) {
    case 'schema-too-new': {
      return 'The HOA database was written by a newer HOA than this one. Update this app, or close the newer HOA windows.';
    }
    case 'database-damaged': {
      return branch
        ? `The development database ${database} (and its -wal and -shm files) is damaged. Branch databases are not automatically backed up. Close all HOA windows and wait for their hubs to exit before moving the database and its sidecars aside. Retry to create a new branch copy from production.`
        : `The HOA database ${database} (and its -wal and -shm files) is damaged. HOA does not replace it. Restore ${HOME}/sql-backups/hoa.backup.sqlite using the recovery steps at ${RECOVERY_DOCS}, then retry.`;
    }
    case 'database-in-use': {
      return `Another HOA hub is already using ${database}. Close the other HOA versions and retry.`;
    }
    case 'database-missing-backup-exists': {
      return `${HOME}/hoa.sqlite is missing, but a backup exists in ${HOME}/sql-backups/. HOA will not start empty over it. Restore the backup using the recovery steps at ${RECOVERY_DOCS}, or delete the backup to start fresh, then retry.`;
    }
    case 'migration-failed': {
      return branch
        ? `A migration failed for the development database ${database}. Branch databases are not automatically backed up. Check the HOA logs before retrying.`
        : `A database migration failed. A copy of the database from before it is in ${HOME}/sql-backups/ (pre-migration-v<N>.sqlite).`;
    }
    case 'database-incomplete': {
      return `${database} is incomplete: its first start never finished. Investigate it, then retry.`;
    }
    case 'home-unwritable': {
      return `HOA cannot write to ${HOME}. Check its permissions and free disk space, then retry.`;
    }
    case 'database-unavailable': {
      return `HOA could not open ${database} for an unexpected reason. The database is not known to be damaged, so do not restore a backup. Check the HOA logs, then retry.`;
    }
    default: {
      const [kind, document = ''] = code.split(':');
      return `HOA could not ${kind === 'import-unreadable' ? 'read' : 'parse'} ${fileOf(document)} while importing your existing Projects and sessions. Fix or remove it, then retry. The file is not modified.`;
    }
  }
};
