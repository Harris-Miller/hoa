/**
 * Recovery and pre-migration copies of the hub database, in `<HOA home>/sql-backups/`. Every copy is made by the owning
 * connection through `node:sqlite`'s online `backup()` into a temporary file and then atomically renamed into place, so
 * a failed copy never replaces the last good one and a copy is never a half-written file. Nothing leaves the machine.
 */
import { Clock, Effect, Option, PubSub, Redacted, Ref, Schema, Semaphore } from 'effect';
import type { Scope } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';

import type { HubSql } from './hubSql.ts';

export const BACKUPS_DIRNAME = 'sql-backups';
/** The recovery backup: the newest consistent copy of the live database. */
export const RECOVERY_BACKUP_FILENAME = 'hoa.backup.sqlite';
/** At most one recovery copy per this long after changes. */
export const RECOVERY_BACKUP_INTERVAL_MS = 30_000;

/** The copy kept until the migration from schema version `version` succeeds. */
export const preMigrationFilename = (version: number): string => `pre-migration-v${String(version)}.sqlite`;

export class BackupFailed extends Schema.TaggedError<BackupFailed>()('BackupFailed', { message: Schema.String }) {}

/** Copies the live database to `destination` (temp file, then rename). Leaves any existing `destination` on failure. */
export const publishCopy = Effect.fnUntraced(function* (sql: HubSql, destination: string) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  yield* fs.makeDirectory(path.dirname(destination), { recursive: true });
  const staging = `${destination}.${String(process.pid)}.tmp`;
  yield* sql.backup(staging).pipe(
    Effect.andThen(fs.rename(staging, destination)),
    Effect.onError(() => fs.remove(staging, { force: true }).pipe(Effect.ignore)),
    Effect.mapError(error => new BackupFailed({ message: error.message })),
  );
});

/** Copy the database as it is before a migration; the caller removes it with {@link discardPreMigrationCopy} on success. */
export const makePreMigrationCopy = (sql: HubSql, directory: string, version: number) =>
  Effect.gen(function* () {
    const path = yield* Path;
    yield* publishCopy(sql, path.join(directory, preMigrationFilename(version)));
  });

export const discardPreMigrationCopy = (directory: string, version: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    yield* fs.remove(path.join(directory, preMigrationFilename(version)), { force: true });
  }).pipe(Effect.ignore);

export type RecoveryBackups = {
  /** Call after every committed change: schedules a copy, at most one per {@link RECOVERY_BACKUP_INTERVAL_MS}. */
  readonly markDirty: Effect.Effect<void>;
  /** Copy now (startup and clean shutdown). Never fails: a failure is reported and the last good copy stays. */
  readonly refreshNow: Effect.Effect<void>;
  /** The message of the most recent failed copy, until a later copy succeeds. */
  readonly lastFailure: Effect.Effect<Option.Option<string>>;
  /** Whether the latest copy failed: a boolean only, since the failure message can name a path. */
  readonly failing: Effect.Effect<boolean>;
  /** Publishes the new `failing` value each time it flips, for the hub to announce. */
  readonly failingChanges: PubSub.PubSub<boolean>;
};

type WorkerState = { readonly dirty: boolean; readonly lastAt: Option.Option<number>; readonly running: boolean };

/** The recovery backup of `sql`, coalesced; the worker lives as long as `Scope`. */
export const makeRecoveryBackups = Effect.fnUntraced(function* (
  sql: HubSql,
  directory: string,
): Effect.fn.Return<RecoveryBackups, never, Scope.Scope | FileSystem | Path> {
  const path = yield* Path;
  const context = yield* Effect.context<FileSystem | Path>();
  const scope = yield* Effect.scope;
  const destination = path.join(directory, RECOVERY_BACKUP_FILENAME);
  const state = yield* Ref.make<WorkerState>({ dirty: false, lastAt: Option.none(), running: false });
  const failure = yield* Ref.make<Option.Option<string>>(Option.none());
  const oneCopyAtATime = yield* Semaphore.make(1);
  const failingChanges = yield* PubSub.unbounded<boolean>();
  /** Stores the outcome of a copy and announces it when `failing` flipped. */
  const record = (message: Option.Option<string>) =>
    Ref.getAndSet(failure, message).pipe(
      Effect.flatMap(previous =>
        Option.isSome(previous) === Option.isSome(message)
          ? Effect.void
          : PubSub.publish(failingChanges, Option.isSome(message)),
      ),
    );

  const copy = oneCopyAtATime.withPermits(1)(
    publishCopy(sql, destination).pipe(
      Effect.provideContext(context),
      Effect.andThen(record(Option.none())),
      Effect.catch(error =>
        record(Option.some(error.message)).pipe(
          Effect.andThen(
            Effect.logWarning('Recovery backup failed; keeping the last good copy', Redacted.make(error.message)),
          ),
        ),
      ),
      Effect.andThen(Clock.currentTimeMillis),
      Effect.flatMap(now => Ref.update(state, current => ({ ...current, lastAt: Option.some(now) }))),
    ),
  );

  const worker: Effect.Effect<void> = Effect.gen(function* () {
    while (true) {
      const now = yield* Clock.currentTimeMillis;
      const { lastAt } = yield* Ref.get(state);
      const wait = Option.match(lastAt, {
        onNone: () => 0,
        onSome: at => Math.max(0, at + RECOVERY_BACKUP_INTERVAL_MS - now),
      });
      yield* Effect.sleep(wait);
      yield* Ref.update(state, current => ({ ...current, dirty: false }));
      yield* copy;
      const finished = yield* Ref.modify(state, current =>
        current.dirty ? ([false, current] as const) : ([true, { ...current, running: false }] as const),
      );
      if (finished) {
        return;
      }
    }
  });

  const markDirty = Ref.modify(state, current => [!current.running, { ...current, dirty: true, running: true }]).pipe(
    Effect.flatMap(start => (start ? Effect.forkIn(worker, scope).pipe(Effect.asVoid) : Effect.void)),
  );

  const refreshNow = Ref.update(state, current => ({ ...current, dirty: false })).pipe(Effect.andThen(copy));

  return {
    failing: Ref.get(failure).pipe(Effect.map(Option.isSome)),
    failingChanges,
    lastFailure: Ref.get(failure),
    markDirty,
    refreshNow,
  };
});
