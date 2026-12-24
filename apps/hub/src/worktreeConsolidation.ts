/**
 * Temporary: remove before the first beta (#645).
 *
 * Worktree consolidation: a Project is keyed by the git repo's primary checkout root, so the Projects that earlier versions
 * made at a linked worktree or a subfolder of the repo move to (or merge into) the Project at the root. Run by the hub on
 * every start, in the background. A Project with Additional directories, a Workspace project, a folder that is gone and a
 * folder git cannot answer for are left alone (retried next start). Sessions keep their cwd, ordinal, pins and Workstream. A user-relocated
 * Project is never moved or merged away.
 * A merge deletes the merged Project: it is irreversible, so a one-time backup is made before the first change.
 */
import { execFile } from 'node:child_process';

import {
  defaultProjectName,
  normalizeProjectPath,
  parseGitCheckout,
  primaryCheckoutRootIn,
} from '@lib/hoa-home/projectPaths';
import {
  CONSOLIDATION_PROJECTS_CHECKED,
  CONSOLIDATION_PROJECTS_MERGED,
  CONSOLIDATION_PROJECTS_MOVED,
  CONSOLIDATION_PROJECTS_SKIPPED,
  CONSOLIDATION_SESSIONS_MOVED,
} from '@lib/orchestration/telemetryKeys';
import { Effect, Option, Redacted } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';

import { BackupFailed, publishCopy } from './database/backups.ts';
import type { HubSql } from './database/hubSql.ts';
import { RELOCATED_PROJECT_KEY_PREFIX } from './database/migrations.ts';
import type { StoreChangeSink } from './store/hubStore.ts';

/** The one-time backup taken before the first change. */
export const CONSOLIDATION_BACKUP_FILENAME = 'pre-worktree-consolidation.sqlite';

/** The primary checkout root of the repo `path` is in; `None` when it is not in a repo with one, or git cannot say. */
export type PrimaryRootOf = (path: string) => Effect.Effect<Option.Option<string>>;

const GIT_TIMEOUT_MS = 5000;

/** Git takes these over `cwd`, so one repo would answer for every Project and the run would merge them all into it. */
const GIT_REPO_OVERRIDES = ['GIT_COMMON_DIR', 'GIT_DIR', 'GIT_WORK_TREE'];

const discoveryEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) => {
      const name = process.platform === 'win32' ? key.toUpperCase() : key;
      return !GIT_REPO_OVERRIDES.includes(name);
    }),
  );

/** Runs `git rev-parse` (common dir, top level, prefix) in `path` (the hub inherits the client's PATH). */
export const gitPrimaryRootOf: PrimaryRootOf = path =>
  Effect.promise(
    () =>
      new Promise<Option.Option<string>>(resolve => {
        // `--path-format` needs git 2.31; any failure (missing git, not a repo, timeout) is "no answer".
        execFile(
          'git',
          ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel', '--show-prefix'],
          { cwd: path, env: discoveryEnv(), timeout: GIT_TIMEOUT_MS, windowsHide: true },
          (error, stdout) => {
            // The same rule the clients use (shared): only `<root>/.git` has a primary checkout.
            const checkout = error === null ? parseGitCheckout(stdout) : undefined;
            const root = checkout === undefined ? undefined : primaryCheckoutRootIn(checkout, path);
            resolve(root === undefined ? Option.none() : Option.some(root));
          },
        );
      }),
  );

export type ConsolidationSummary = {
  readonly checked: number;
  readonly merged: number;
  readonly moved: number;
  readonly sessionsMoved: number;
  readonly skipped: number;
};

type Row = { readonly created_at: number; readonly cwd: string; readonly id: string; readonly name: string };

/** The oldest first (`created_at`, then `id`). */
const byAge = (left: Row, right: Row): number =>
  left.created_at - right.created_at || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

export type ConsolidationOptions = {
  /** The one-time backup; the run is skipped when it fails. A no-op when the file already exists. */
  readonly backup: Effect.Effect<void, BackupFailed>;
  readonly exists: (path: string) => Effect.Effect<boolean>;
  readonly notify: StoreChangeSink;
  readonly primaryRootOf: PrimaryRootOf;
  readonly sql: HubSql;
};

/** The backup: `sql-backups/pre-worktree-consolidation.sqlite` through the same copy as the recovery backup; kept if it exists. */
export const makeConsolidationBackup = (
  sql: HubSql,
  directory: string,
): Effect.Effect<void, BackupFailed, FileSystem | Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const destination = path.join(directory, CONSOLIDATION_BACKUP_FILENAME);
    const exists = yield* fs
      .exists(destination)
      .pipe(Effect.mapError(error => new BackupFailed({ message: error.message })));
    if (!exists) {
      yield* publishCopy(sql, destination).pipe(Effect.mapError(error => new BackupFailed({ message: error.message })));
    }
  });

/**
 * One run. Never fails: a failure is logged (without paths) and the run ends; whatever was committed is announced.
 * Idempotent: a second run finds nothing to do.
 */
export const runWorktreeConsolidation = (options: ConsolidationOptions): Effect.Effect<ConsolidationSummary> => {
  const { backup, exists, notify, primaryRootOf, sql } = options;
  const changedProjects = new Set<string>();
  const movedSessions = new Map<string, string[]>();
  let checked = 0;
  let skipped = 0;
  let moved = 0;
  let merged = 0;
  let sessionsMoved = 0;

  const readCandidate = (id: string) =>
    sql<Row & { readonly dirs_key: string; readonly kind: string }>`
      SELECT id, name, cwd, created_at, dirs_key, kind FROM projects WHERE id = ${id}
    `.pipe(
      Effect.map(([row]) => (row?.kind === 'directory' && row.dirs_key === '' && row.cwd !== null ? row : undefined)),
    );

  /** Read inside each write transaction: a relocation may land (cwd unchanged) after the run listed its candidates. */
  const isRelocated = (id: string) =>
    sql`SELECT 1 FROM meta WHERE key = ${RELOCATED_PROJECT_KEY_PREFIX + id}`.pipe(Effect.map(rows => rows.length > 0));

  /** One transaction: the candidate becomes the Project at `root`, unless it changed or a Project is there now. */
  const move = (candidate: Row, root: string) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const row = yield* readCandidate(candidate.id);
        if (row?.cwd !== candidate.cwd || (yield* isRelocated(row.id))) return false;
        const there = yield* sql`SELECT 1 FROM projects WHERE kind = 'directory' AND cwd = ${root} AND dirs_key = ''`;
        if (there.length > 0) return false;
        const name =
          row.name === defaultProjectName(row.cwd, 'directory') ? defaultProjectName(root, 'directory') : row.name;
        yield* sql`UPDATE projects SET cwd = ${root}, name = ${name} WHERE id = ${row.id}`;
        return true;
      }),
    );

  /** One transaction: the candidate's sessions go to the target and the candidate is deleted (`project_directories` cascades). */
  const merge = (candidate: Row, targetId: string, root: string) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const [from, target] = [yield* readCandidate(candidate.id), yield* readCandidate(targetId)];
        // The target may have been relocated away from the root meanwhile.
        if (from?.cwd !== candidate.cwd || target?.cwd !== root || (yield* isRelocated(from.id))) return undefined;
        const sessions = yield* sql<{ readonly launch_target: string; readonly session_id: string }>`
          SELECT launch_target, session_id FROM sessions WHERE project_id = ${from.id}
        `;
        yield* sql`UPDATE sessions SET project_id = ${target.id} WHERE project_id = ${from.id}`;
        yield* sql`DELETE FROM projects WHERE id = ${from.id}`;
        return sessions;
      }),
    );

  const mergeInto = (candidate: Row, targetId: string, root: string) =>
    Effect.gen(function* () {
      const sessions = yield* merge(candidate, targetId, root);
      if (sessions === undefined) {
        skipped += 1;
        return;
      }
      merged += 1;
      sessionsMoved += sessions.length;
      changedProjects.add(candidate.id);
      changedProjects.add(targetId);
      for (const session of sessions) {
        movedSessions.set(session.launch_target, [
          ...(movedSessions.get(session.launch_target) ?? []),
          session.session_id,
        ]);
      }
    });

  /** The Projects (oldest first) that belong at `root`: the Project there (or the oldest, moved there) takes the rest. */
  const consolidateRoot = (root: string, ordered: readonly Row[], existing: Row | undefined) =>
    Effect.gen(function* () {
      const [oldest, ...others] = ordered;
      const movable = existing === undefined ? oldest : undefined;
      if (movable !== undefined && !(yield* move(movable, root))) {
        skipped += ordered.length;
        return;
      }
      if (movable !== undefined) {
        moved += 1;
        changedProjects.add(movable.id);
      }
      const target = existing ?? movable;
      if (target === undefined) return;
      yield* Effect.forEach(
        movable === undefined ? ordered : others,
        candidate => mergeInto(candidate, target.id, root),
        {
          discard: true,
        },
      );
    });

  const consolidate = Effect.gen(function* () {
    const rows = yield* sql<Row>`
      SELECT id, name, cwd, created_at FROM projects WHERE kind = 'directory' AND dirs_key = '' AND cwd IS NOT NULL
    `;
    checked = rows.length;
    const relocated = new Set((yield* sql<{ readonly key: string }>`SELECT key FROM meta`).map(row => row.key));
    const groups = new Map<string, Row[]>();
    // A relocated Project stays exactly where the user put it.
    for (const row of rows.filter(candidate => !relocated.has(RELOCATED_PROJECT_KEY_PREFIX + candidate.id))) {
      // Git only runs for a Project that could be consolidated, and only for a folder that still exists.
      const root = (yield* exists(row.cwd))
        ? Option.map(yield* primaryRootOf(row.cwd), normalizeProjectPath)
        : Option.none<string>();
      if (Option.isNone(root)) {
        skipped += 1;
      } else if (root.value !== row.cwd) {
        groups.set(root.value, [...(groups.get(root.value) ?? []), row]);
      }
    }
    if (groups.size === 0) return;
    const saved = yield* backup.pipe(Effect.option);
    if (Option.isNone(saved)) {
      skipped += groups.size;
      return yield* Effect.logWarning('Worktree consolidation skipped: the backup could not be written');
    }
    yield* Effect.forEach(
      groups,
      ([root, members]) =>
        consolidateRoot(
          root,
          members.toSorted(byAge),
          rows.find(row => row.cwd === root),
        ),
      { discard: true },
    );
  });

  const announce = Effect.gen(function* () {
    if (changedProjects.size > 0) yield* notify({ ids: [...changedProjects], kind: 'projects' });
    for (const [launchTarget, ids] of movedSessions) {
      yield* notify({ ids, kind: 'sessions', launchTargets: [launchTarget] });
    }
  });

  return consolidate.pipe(
    // The database is not part of the hub's trace (root ADR 0002): its spans carry statement text.
    Effect.withTracerEnabled(false),
    Effect.catchCause(cause => Effect.logWarning('Worktree consolidation stopped', Redacted.make(cause))),
    Effect.andThen(announce),
    Effect.andThen(
      Effect.sync(() => ({ checked, merged, moved, sessionsMoved, skipped }) satisfies ConsolidationSummary),
    ),
    Effect.tap(summary =>
      Effect.annotateCurrentSpan({
        [CONSOLIDATION_PROJECTS_CHECKED]: summary.checked,
        [CONSOLIDATION_PROJECTS_MERGED]: summary.merged,
        [CONSOLIDATION_PROJECTS_MOVED]: summary.moved,
        [CONSOLIDATION_PROJECTS_SKIPPED]: summary.skipped,
        [CONSOLIDATION_SESSIONS_MOVED]: summary.sessionsMoved,
      }),
    ),
    Effect.withSpan('worktreeConsolidation', { root: true }),
  );
};
