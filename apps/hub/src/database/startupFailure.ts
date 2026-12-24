import { StartupCode } from '@lib/orchestration/protocol';
import { Schema } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';

/**
 * The hub bound its port but could not bring its database up. `code` is the closed value `/health` reports; `detail`
 * is for the hub log only (it can name files), so it is never sent over the wire.
 */
export class StartupFailure extends Schema.TaggedError<StartupFailure>()('StartupFailure', {
  code: StartupCode,
  detail: Schema.String,
}) {}

/** SQLITE_CORRUPT and SQLITE_NOTADB (and their extended codes). */
const DAMAGED_ERROR_CODES = new Set([11, 26]);

/** SQLITE_PERM, SQLITE_READONLY, SQLITE_IOERR, SQLITE_FULL, SQLITE_CANTOPEN: the file is fine, the home is not writable. */
const UNWRITABLE_ERROR_CODES = new Set([3, 8, 10, 13, 14]);

/** The primary SQLite result code of a `node:sqlite` error: the low byte of its (possibly extended) `errcode`. */
export const sqlitePrimaryCode = (cause: unknown): number | undefined =>
  typeof cause === 'object' && cause !== null && 'errcode' in cause && typeof cause.errcode === 'number'
    ? cause.errcode % 256
    : undefined;

/** Maps a driver failure while opening or reading an existing database to the code that explains it. */
export const classifyOpenFailure = (error: SqlError): StartupFailure => {
  const code = sqlitePrimaryCode(error.reason.cause);
  const detail = `${error.reason._tag}: ${error.reason.message ?? error.message}`;
  if (error.reason._tag === 'LockTimeoutError') {
    return new StartupFailure({ code: 'database-in-use', detail });
  }
  if (code !== undefined && DAMAGED_ERROR_CODES.has(code)) {
    return new StartupFailure({ code: 'database-damaged', detail });
  }
  if (
    error.reason._tag === 'ConnectionError' ||
    error.reason._tag === 'AuthorizationError' ||
    (code !== undefined && UNWRITABLE_ERROR_CODES.has(code))
  ) {
    return new StartupFailure({ code: 'home-unwritable', detail });
  }
  // Anything unrecognised is not evidence of damage, so it never tells the user to restore a backup.
  return new StartupFailure({ code: 'database-unavailable', detail });
};
