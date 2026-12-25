/**
 * The hub's one importer (root ADR 0008): adds another HOA database's Projects, Workstreams, Tracked sessions and
 * Session links to this one. It works from a consistent snapshot (from the owning hub when one is running, else a
 * read-only copy of the closed file), merges in a single transaction, and only ever adds: what exists here keeps its
 * own metadata, and sessions removed here stay removed. The source is never written to.
 */
import { randomUUID } from 'node:crypto';
import { backup, DatabaseSync } from 'node:sqlite';

import { NodeFileSystem, NodePath } from '@effect/platform-node';
import {
  databaseIdentity,
  Discovery,
  discoveryFilename,
  HUB_APP_ID,
  HUB_HOST,
  ImportFailureCode,
  LegacyBranchDatabaseFile,
  PRODUCTION_DATABASE_FILE,
  PROTOCOL_VERSION,
  StartupCode,
  StoreInternalError,
} from '@lib/orchestration/protocol';
import type { HubProfile, LegacyBranchImportEntry } from '@lib/orchestration/protocol';
import { IMPORT_CODE } from '@lib/orchestration/telemetryKeys';
import { Clock, Effect, Layer, Option, Redacted, Schema } from 'effect';
import type { Scope, Semaphore } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import type { SqlError } from 'effect/sql/SqlError';

import type { ImportOps, StoreChangeSink } from '../store/hubStore.ts';
import type { HubSql } from './hubSql.ts';
import { LATEST_SCHEMA_VERSION, RELOCATED_PROJECT_KEY_PREFIX } from './migrations.ts';
import { COMPLETION_KEY } from './open.ts';
import { sqlitePrimaryCode } from './startupFailure.ts';

export class ImportFailed extends Schema.TaggedError<ImportFailed>()('ImportFailed', { code: ImportFailureCode }) {}

const HEALTH_TIMEOUT_MS = 1500;
const SNAPSHOT_TIMEOUT_MS = 30_000;
const BUSY_TIMEOUT_MS = 500;

const failed = (code: ImportFailureCode) => new ImportFailed({ code });

const sqliteFailure = (error: unknown): ImportFailed => {
  if (error instanceof ImportFailed) {
    return error;
  }
  const code = sqlitePrimaryCode(error);
  // 5 SQLITE_BUSY, 6 SQLITE_LOCKED, 11 SQLITE_CORRUPT, 26 SQLITE_NOTADB
  return failed(
    code === 5 || code === 6 ? 'source-busy' : code === 11 || code === 26 ? 'database-damaged' : 'snapshot-failed',
  );
};

/** A consistent standalone copy of a database no hub is serving, opened read-only. */
export const snapshotClosedDatabase = Effect.fnUntraced(function* (sourcePath: string, stagingDir: string) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  if (!(yield* fs.exists(sourcePath).pipe(Effect.orElseSucceed(() => false)))) {
    return yield* failed('source-not-found');
  }
  const snapshotPath = path.join(stagingDir, `closed-${randomUUID()}.sqlite`);
  yield* Effect.tryPromise({
    catch: sqliteFailure,
    try: async () => {
      const db = new DatabaseSync(sourcePath, { readOnly: true, timeout: BUSY_TIMEOUT_MS });
      try {
        // `backup()` retries a busy source forever, so find out that it is held before starting it.
        db.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get();
        await backup(db, snapshotPath);
      } finally {
        db.close();
      }
    },
  }).pipe(
    Effect.timeoutOrElse({
      duration: SNAPSHOT_TIMEOUT_MS,
      orElse: () => Effect.fail(failed('source-busy')),
    }),
  );
  return snapshotPath;
});

const HealthIdentity = Schema.Struct({
  app: Schema.Literal(HUB_APP_ID),
  databaseIdentity: Schema.optionalKey(Schema.String),
  pid: Schema.Number,
  protocolVersion: Schema.Number,
  code: Schema.optionalKey(StartupCode),
  ready: Schema.optionalKey(Schema.Boolean),
});

export type PeerSnapshot = { readonly snapshotPath: string; readonly sourceState: 'running' | 'stopped' };

/** A snapshot of the other profile's database: from its hub when one is running, else from the closed file. */
export const snapshotPeerDatabase = Effect.fnUntraced(function* (
  peerHome: string,
  peerProfile: HubProfile,
  stagingDir: string,
) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const discovery = yield* fs
    .readFileString(path.join(peerHome, discoveryFilename(peerProfile)))
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Discovery))), Effect.option);
  if (Option.isSome(discovery)) {
    const { pid, port, secret } = discovery.value;
    const health = yield* Effect.tryPromise(async () => {
      const response = await fetch(`http://${HUB_HOST}:${port}/health`, {
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      const body: unknown = await response.json();
      return body;
    }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(HealthIdentity)), Effect.option);
    // A dead hub's discovery file, or something else on its old port, means the file is closed.
    if (Option.isSome(health) && health.value.pid === pid) {
      if (
        health.value.protocolVersion !== PROTOCOL_VERSION ||
        health.value.databaseIdentity !== databaseIdentity(PRODUCTION_DATABASE_FILE, peerProfile)
      ) {
        return yield* failed('incompatible-hub');
      }
      if (health.value.ready !== true) {
        const { code } = health.value;
        return yield* failed(
          code === 'schema-too-new' || code === 'database-damaged' || code === 'database-incomplete'
            ? code
            : 'source-busy',
        );
      }
      const bytes = yield* Effect.tryPromise({
        catch: () => failed('snapshot-failed'),
        try: async () => {
          const response = await fetch(`http://${HUB_HOST}:${port}/snapshot?secret=${encodeURIComponent(secret)}`, {
            method: 'POST',
            signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS),
          });
          if (!response.ok) {
            throw new Error('snapshot refused');
          }
          return new Uint8Array(await response.arrayBuffer());
        },
      });
      const snapshotPath = path.join(stagingDir, `peer-${randomUUID()}.sqlite`);
      yield* fs.writeFile(snapshotPath, bytes).pipe(Effect.mapError(() => failed('snapshot-failed')));
      const fromHub: PeerSnapshot = { snapshotPath, sourceState: 'running' };
      return fromHub;
    }
  }
  const snapshotPath = yield* snapshotClosedDatabase(path.join(peerHome, PRODUCTION_DATABASE_FILE), stagingDir);
  const fromFile: PeerSnapshot = { snapshotPath, sourceState: 'stopped' };
  return fromFile;
});

type ProjectRow = {
  readonly archived_at: number | null;
  readonly created_at: number;
  readonly cwd: string | null;
  readonly dirs_key: string;
  readonly id: string;
  readonly kind: 'directory' | 'workspace';
  readonly name: string;
  readonly pinned_at: number | null;
  readonly workspace_file: string | null;
};
type DirectoryRow = { readonly ordinal: number; readonly path: string; readonly project_id: string };
type WorkstreamRow = {
  readonly archived: number;
  readonly created_at: number;
  readonly default_additional_directories: string | null;
  readonly default_cwd: string | null;
  readonly id: string;
  readonly name: string;
};
type SessionRow = {
  readonly cwd: string;
  readonly last_activity_at: number | null;
  readonly last_viewed_at: number | null;
  readonly launch_target: string;
  readonly origin: string;
  readonly payload: string;
  readonly pinned_at: number | null;
  readonly project_id: string | null;
  readonly project_membership: string;
  /** Absent in a snapshot older than the column. */
  readonly reopen_cwd?: string | null;
  readonly session_id: string;
  readonly workstream_id: string | null;
  readonly workstream_ordinal: number | null;
};
type LinkRow = {
  readonly created_at: number | null;
  readonly from_launch_target: string;
  readonly from_session_id: string;
  readonly handoff_mode: string | null;
  readonly kind: string;
  readonly to_launch_target: string;
  readonly to_session_id: string;
  readonly tool_call_id: string | null;
};

const REQUIRED_TABLES = ['projects', 'project_directories', 'workstreams', 'sessions', 'session_links'] as const;

/** Checks the snapshot is one this build can read, then reads everything into memory. */
const readSnapshot = (snapshotPath: string) =>
  Effect.try({
    catch: sqliteFailure,
    try: () => {
      const db = new DatabaseSync(snapshotPath, { readOnly: true });
      try {
        if (db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') {
          throw failed('database-damaged');
        }
        const tables = new Set(
          db
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all()
            .map(row => row.name),
        );
        const version = tables.has('effect_sql_migrations')
          ? Number(db.prepare('SELECT max(migration_id) AS latest FROM effect_sql_migrations').get()?.latest ?? 0)
          : 0;
        if (version > LATEST_SCHEMA_VERSION) {
          throw failed('schema-too-new');
        }
        if (
          version === 0 ||
          !tables.has('meta') ||
          db.prepare('SELECT 1 FROM meta WHERE key = ?').get(COMPLETION_KEY) === undefined ||
          !REQUIRED_TABLES.every(table => tables.has(table))
        ) {
          throw failed('database-incomplete');
        }
        const all = (query: string) => db.prepare(query).all() as unknown;
        return {
          directories: all('SELECT * FROM project_directories ORDER BY project_id, ordinal') as readonly DirectoryRow[],
          links: all('SELECT * FROM session_links ORDER BY id') as readonly LinkRow[],
          projects: all('SELECT * FROM projects ORDER BY ordinal') as readonly ProjectRow[],
          metaKeys: new Set((all('SELECT key FROM meta') as readonly { readonly key: string }[]).map(row => row.key)),
          sessions: all('SELECT * FROM sessions ORDER BY launch_target, pin_ordinal, ordinal') as readonly SessionRow[],
          workstreams: all('SELECT * FROM workstreams ORDER BY ordinal') as readonly WorkstreamRow[],
        };
      } finally {
        db.close();
      }
    },
  });

export type ImportCounts = {
  readonly linksAdded: number;
  readonly projectsAdded: number;
  readonly sessionsAdded: number;
  readonly sessionsSkippedExisting: number;
  readonly sessionsSkippedRemoved: number;
  readonly workstreamsAdded: number;
};

/**
 * Merges a snapshot into the destination in one transaction, then announces what changed. `extraWork` runs inside the
 * same transaction, so a record of the import commits with the data or not at all.
 */
export const applySnapshotToDestination = Effect.fnUntraced(function* (
  sql: HubSql,
  snapshotPath: string,
  notify: StoreChangeSink,
  extraWork: (counts: ImportCounts) => Effect.Effect<unknown, SqlError> = () => Effect.void,
) {
  const source = yield* readSnapshot(snapshotPath);
  const merge = Effect.gen(function* () {
    const projectIds = new Map<string, string>();
    const newProjects: string[] = [];
    for (const project of source.projects) {
      const [equivalent] =
        project.kind === 'workspace'
          ? yield* sql<{ readonly id: string }>`
              SELECT id FROM projects WHERE kind = 'workspace' AND workspace_file = ${project.workspace_file}`
          : yield* sql<{ readonly id: string }>`
              SELECT id FROM projects WHERE kind = 'directory' AND cwd = ${project.cwd} AND dirs_key = ${project.dirs_key}`;
      if (equivalent === undefined) {
        const taken = yield* sql`SELECT 1 FROM projects WHERE id = ${project.id}`;
        const id = taken.length > 0 ? randomUUID() : project.id;
        yield* sql`
          INSERT INTO projects (id, name, kind, cwd, workspace_file, dirs_key, ordinal, pinned_at, archived_at, created_at)
          VALUES (
            ${id}, ${project.name}, ${project.kind}, ${project.cwd}, ${project.workspace_file}, ${project.dirs_key},
            (SELECT coalesce(max(ordinal), 0) + 1 FROM projects), ${project.pinned_at}, ${project.archived_at},
            ${project.created_at}
          )
        `;
        for (const directory of source.directories.filter(entry => entry.project_id === project.id)) {
          yield* sql`
            INSERT INTO project_directories (project_id, ordinal, path)
            VALUES (${id}, ${directory.ordinal}, ${directory.path})
          `;
        }
        if (source.metaKeys.has(RELOCATED_PROJECT_KEY_PREFIX + project.id)) {
          yield* sql`
            INSERT OR REPLACE INTO meta (key, value) VALUES (${RELOCATED_PROJECT_KEY_PREFIX + id}, ${project.cwd})
          `;
        }
        projectIds.set(project.id, id);
        newProjects.push(id);
      } else {
        projectIds.set(project.id, equivalent.id);
      }
    }

    const newWorkstreams: string[] = [];
    const changedWorkstreams = new Set<string>();
    for (const workstream of source.workstreams) {
      const existing = yield* sql`SELECT 1 FROM workstreams WHERE id = ${workstream.id}`;
      if (existing.length === 0) {
        yield* sql`
        INSERT INTO workstreams (id, name, archived, ordinal, created_at, default_cwd, default_additional_directories)
        VALUES (
          ${workstream.id}, ${workstream.name}, ${workstream.archived},
          (SELECT coalesce(max(ordinal), 0) + 1 FROM workstreams), ${workstream.created_at}, ${workstream.default_cwd},
          ${workstream.default_additional_directories}
        )
      `;
        newWorkstreams.push(workstream.id);
        changedWorkstreams.add(workstream.id);
      }
    }

    const knownWorkstreams = new Set(
      (yield* sql<{ readonly id: string }>`SELECT id FROM workstreams`).map(row => row.id),
    );
    // Imported members follow the ones already here, in the source's member order (rows arrive in list order).
    const lastMember = new Map(
      (yield* sql<{ readonly id: string; readonly last: number | null }>`
        SELECT workstream_id AS id, max(workstream_ordinal) AS last FROM sessions
        WHERE workstream_id IS NOT NULL GROUP BY workstream_id`).map(row => [row.id, row.last ?? 0]),
    );
    const changedSessions = new Map<string, Set<string>>();
    const touch = (launchTarget: string, sessionId: string) => {
      changedSessions.set(launchTarget, (changedSessions.get(launchTarget) ?? new Set()).add(sessionId));
    };
    const tracked = (launchTarget: string, sessionId: string) =>
      sql`SELECT 1 FROM sessions WHERE launch_target = ${launchTarget} AND session_id = ${sessionId}`.pipe(
        Effect.map(rows => rows.length > 0),
      );
    const removedHere = (launchTarget: string, sessionId: string) =>
      sql`SELECT 1 FROM removed_sessions WHERE launch_target = ${launchTarget} AND session_id = ${sessionId}`.pipe(
        Effect.map(rows => rows.length > 0),
      );
    let sessionsAdded = 0;
    let sessionsSkippedExisting = 0;
    let sessionsSkippedRemoved = 0;
    for (const session of source.sessions) {
      const { launch_target: launchTarget, session_id: sessionId } = session;
      if (yield* tracked(launchTarget, sessionId)) {
        sessionsSkippedExisting += 1;
      } else if (yield* removedHere(launchTarget, sessionId)) {
        sessionsSkippedRemoved += 1;
      } else {
        const projectId = session.project_id === null ? null : (projectIds.get(session.project_id) ?? null);
        const membership =
          projectId !== null
            ? 'project'
            : session.project_membership === 'project'
              ? 'unmatched_legacy'
              : session.project_membership;
        const workstreamId =
          session.workstream_id !== null && knownWorkstreams.has(session.workstream_id) ? session.workstream_id : null;
        const workstreamOrdinal =
          workstreamId === null ? null : (lastMember.get(workstreamId) ?? 0) + (session.workstream_ordinal ?? 1);
        yield* sql`
          INSERT INTO sessions (
            launch_target, session_id, cwd, revision, project_id, workstream_id, ordinal, pin_ordinal, workstream_ordinal,
            project_membership, pinned_at, origin, last_activity_at, last_viewed_at, payload, reopen_cwd
          ) VALUES (
            ${launchTarget}, ${sessionId}, ${session.cwd}, ${randomUUID()}, ${projectId}, ${workstreamId},
            (SELECT count(*) FROM sessions WHERE launch_target = ${launchTarget} AND cwd = ${session.cwd}),
            CASE WHEN ${session.pinned_at} IS NULL THEN NULL
              ELSE (SELECT coalesce(max(pin_ordinal), 0) + 1 FROM sessions WHERE launch_target = ${launchTarget}) END,
            ${workstreamOrdinal}, ${membership}, ${session.pinned_at}, ${session.origin}, ${session.last_activity_at},
            ${session.last_viewed_at}, ${session.payload}, ${session.reopen_cwd ?? null}
          )
        `;
        sessionsAdded += 1;
        touch(launchTarget, sessionId);
        if (workstreamId !== null) {
          changedWorkstreams.add(workstreamId);
        }
      }
    }

    let linksAdded = 0;
    for (const link of source.links) {
      const known =
        (yield* tracked(link.from_launch_target, link.from_session_id)) ||
        (yield* tracked(link.to_launch_target, link.to_session_id));
      const inserted = known
        ? yield* sql`
        INSERT OR IGNORE INTO session_links (
          from_launch_target, from_session_id, to_launch_target, to_session_id, kind, handoff_mode, tool_call_id, created_at
        ) VALUES (
          ${link.from_launch_target}, ${link.from_session_id}, ${link.to_launch_target}, ${link.to_session_id},
          ${link.kind}, ${link.handoff_mode}, ${link.tool_call_id}, ${link.created_at}
        )
        RETURNING id
      `
        : [];
      if (inserted.length > 0) {
        linksAdded += 1;
        touch(link.from_launch_target, link.from_session_id);
        touch(link.to_launch_target, link.to_session_id);
      }
    }

    const counts: ImportCounts = {
      linksAdded,
      projectsAdded: newProjects.length,
      sessionsAdded,
      sessionsSkippedExisting,
      sessionsSkippedRemoved,
      workstreamsAdded: newWorkstreams.length,
    };
    yield* extraWork(counts);
    return { changedSessions, changedWorkstreams, counts, newProjects };
  });
  const merged = yield* sql.withTransaction(merge);

  if (merged.newProjects.length > 0) {
    yield* notify({ ids: merged.newProjects, kind: 'projects' });
  }
  if (merged.changedWorkstreams.size > 0) {
    yield* notify({ ids: [...merged.changedWorkstreams], kind: 'workstreams' });
  }
  for (const [launchTarget, ids] of merged.changedSessions) {
    yield* notify({ ids: [...ids], kind: 'sessions', launchTargets: [launchTarget] });
  }
  return merged.counts;
});

type LegacyRow = {
  readonly code: ImportFailureCode | null;
  readonly filename: string;
  readonly links_added: number;
  readonly projects_added: number;
  readonly sessions_added: number;
  readonly status: 'failed' | 'imported';
  readonly updated_at: number;
  readonly workstreams_added: number;
};

const NodeServices = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);
const isLegacyFile = Schema.is(LegacyBranchDatabaseFile);

/** Production has nothing to give, and waiting will not change that, so the legacy databases go ahead without it. */
const NOTHING_TO_WAIT_FOR: ReadonlySet<ImportFailureCode> = new Set([
  'source-not-found',
  'database-damaged',
  'database-incomplete',
]);

export type ImportOptions = {
  readonly sql: HubSql;
  /** This hub's home, where snapshots are staged. */
  readonly home: string | undefined;
  readonly peerHome: string | undefined;
  readonly profile: HubProfile;
  readonly notify: StoreChangeSink;
  /** Shared by every import in the hub, so they run one at a time. */
  readonly lock: Semaphore.Semaphore;
};

/** The Hub store's cross-home import requests. */
export const makeImportOps = (options: ImportOptions): ImportOps => {
  const { home, lock, notify, peerHome, profile, sql } = options;
  const source: HubProfile = profile === 'dev' ? 'prod' : 'dev';

  const staging: Effect.Effect<string, ImportFailed, FileSystem | Path | Scope.Scope> = Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const directory = path.join(home ?? '', 'tmp-import');
    yield* fs.makeDirectory(directory, { recursive: true });
    return yield* fs.makeTempDirectoryScoped({ directory });
  }).pipe(Effect.mapError(() => failed('snapshot-failed')));

  const internal = (error: SqlError) =>
    Effect.logError('Hub import query failed', Redacted.make(error)).pipe(
      Effect.andThen(Effect.fail(new StoreInternalError({}))),
    );

  const report = sql<LegacyRow>`SELECT * FROM legacy_branch_imports ORDER BY filename`.pipe(
    Effect.map(rows => ({
      entries: rows.map((row): LegacyBranchImportEntry => ({
        code: row.code,
        filename: row.filename,
        linksAdded: row.links_added,
        projectsAdded: row.projects_added,
        sessionsAdded: row.sessions_added,
        status: row.status,
        updatedAt: row.updated_at,
        workstreamsAdded: row.workstreams_added,
      })),
    })),
  );

  const record = (filename: string, code: ImportFailureCode | null, counts?: ImportCounts) =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap(
        now => sql`
          INSERT OR REPLACE INTO legacy_branch_imports (
            filename, status, code, sessions_added, projects_added, workstreams_added, links_added, updated_at
          ) VALUES (
            ${filename}, ${code === null ? 'imported' : 'failed'}, ${code}, ${counts?.sessionsAdded ?? 0},
            ${counts?.projectsAdded ?? 0}, ${counts?.workstreamsAdded ?? 0}, ${counts?.linksAdded ?? 0}, ${now}
          )
        `,
      ),
    );

  const pullFromPeer = Effect.fnUntraced(function* (from: string) {
    const { snapshotPath, sourceState } = yield* snapshotPeerDatabase(from, source, yield* staging);
    const counts = yield* applySnapshotToDestination(sql, snapshotPath, notify);
    return { _tag: 'imported' as const, ...counts, source, sourceState };
  }, Effect.scoped);

  const importLegacy = (directory: string, filename: string) =>
    Effect.gen(function* () {
      const path = yield* Path;
      const snapshot = yield* snapshotClosedDatabase(path.join(directory, filename), yield* staging);
      yield* applySnapshotToDestination(sql, snapshot, notify, counts => record(filename, null, counts));
    }).pipe(
      Effect.scoped,
      Effect.catchTags({
        ImportFailed: error =>
          Effect.logWarning('Legacy database import failed').pipe(
            Effect.annotateLogs({ [IMPORT_CODE]: error.code }),
            Effect.andThen(record(filename, error.code)),
          ),
        SqlError: error =>
          Effect.logWarning('Legacy database import failed', Redacted.make(error)).pipe(
            Effect.andThen(record(filename, 'snapshot-failed')),
          ),
      }),
    );

  /**
   * Every legacy database not yet imported, in name order. They began as copies of production and what is here first
   * wins, so production is pulled before them; while it cannot be read for now, they fail with its reason and wait for a
   * retry. Forgets failures whose file is gone, and announces any row
   * change (also when the run fails part way).
   */
  const importLegacyDatabases = Effect.gen(function* () {
    if (profile !== 'dev' || peerHome === undefined || home === undefined) {
      return;
    }
    const fs = yield* FileSystem;
    // An unreadable home says nothing about which files are gone.
    const names = yield* fs.readDirectory(peerHome).pipe(Effect.option);
    if (Option.isNone(names)) {
      return;
    }
    const files = new Set(names.value.filter(name => isLegacyFile(name)));
    const { entries } = yield* report;
    const stale = entries.filter(entry => entry.status === 'failed' && !files.has(entry.filename));
    const done = new Set(entries.flatMap(entry => (entry.status === 'imported' ? [entry.filename] : [])));
    const pending = [...files].filter(name => !done.has(name)).toSorted();
    if (stale.length === 0 && pending.length === 0) {
      return;
    }
    yield* Effect.gen(function* () {
      for (const { filename } of stale) {
        yield* sql`DELETE FROM legacy_branch_imports WHERE filename = ${filename} AND status = 'failed'`;
      }
      if (pending.length === 0) {
        return;
      }
      const blocked = yield* pullFromPeer(peerHome).pipe(
        Effect.as(undefined),
        Effect.catchTag('ImportFailed', ({ code }) => Effect.succeed(NOTHING_TO_WAIT_FOR.has(code) ? undefined : code)),
      );
      for (const filename of pending) {
        yield* blocked === undefined ? importLegacy(peerHome, filename) : record(filename, blocked);
      }
    }).pipe(Effect.ensuring(notify({ ids: [], kind: 'legacyImports' })));
  });

  return {
    importFromPeer: () => {
      const unavailable = (code: ImportFailureCode) => ({ _tag: 'unavailable' as const, code, source });
      if (peerHome === undefined || home === undefined) {
        return Effect.succeed(unavailable('no-peer-home'));
      }
      return lock.withPermits(1)(
        pullFromPeer(peerHome).pipe(
          Effect.catchTags({
            ImportFailed: error =>
              Effect.logWarning('Cross-home import unavailable').pipe(
                Effect.annotateLogs({ [IMPORT_CODE]: error.code }),
                Effect.as(unavailable(error.code)),
              ),
            SqlError: internal,
          }),
          Effect.provide(NodeServices),
        ),
      );
    },
    legacyBranchImportStatus: () => report.pipe(Effect.catchTag('SqlError', internal)),
    retryLegacyBranchImports: () =>
      lock.withPermits(1)(
        importLegacyDatabases.pipe(
          Effect.andThen(report),
          Effect.catchTag('SqlError', internal),
          Effect.provide(NodeServices),
        ),
      ),
  };
};
