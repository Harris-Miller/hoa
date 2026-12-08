/**
 * The human message for a hub that bound its port but could not open its database. The hub reports only a closed code (its
 * `/health` is unauthenticated, so never a path or message); the client builds the text from the code and the paths it
 * already knows.
 */
import type { StartupCode } from '@lib/hub/protocol';

const HOME = '~/.hoa';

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
export const startupMessage = (code: StartupCode): string => {
  switch (code) {
    case 'schema-too-new': {
      return 'The HOA database was written by a newer HOA than this one. Update this app, or close the newer HOA windows.';
    }
    case 'database-damaged': {
      return `The HOA database ${HOME}/hoa.sqlite (and its -wal and -shm files) is damaged. HOA does not replace it. Restore ${HOME}/sql-backups/hoa.backup.sqlite using the recovery steps in the HOA docs, then retry.`;
    }
    case 'database-in-use': {
      return `Another HOA hub is already using ${HOME}/hoa.sqlite. Close the other HOA versions and retry.`;
    }
    case 'database-missing-backup-exists': {
      return `${HOME}/hoa.sqlite is missing, but a backup exists in ${HOME}/sql-backups/. HOA will not start empty over it. Restore the backup using the recovery steps in the HOA docs, or delete the backup to start fresh, then retry.`;
    }
    case 'migration-failed': {
      return `A database migration failed. A copy of the database from before it is in ${HOME}/sql-backups/ (pre-migration-v<N>.sqlite).`;
    }
    case 'database-incomplete': {
      return `${HOME}/hoa.sqlite is incomplete: its first start never finished. Investigate it, then retry.`;
    }
    case 'home-unwritable': {
      return `HOA cannot write to ${HOME}. Check its permissions and free disk space, then retry.`;
    }
    case 'database-unavailable': {
      return `HOA could not open ${HOME}/hoa.sqlite for an unexpected reason. The database is not known to be damaged, so do not restore a backup. Check the HOA logs, then retry.`;
    }
    default: {
      const [kind, document = ''] = code.split(':');
      return `HOA could not ${kind === 'import-unreadable' ? 'read' : 'parse'} ${fileOf(document)} while importing your existing Projects and sessions. Fix or remove it, then retry. The file is not modified.`;
    }
  }
};
