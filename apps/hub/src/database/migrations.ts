/**
 * The hub database's schema history, bundled as TypeScript so it ships inside `hub.mjs` (no migration files to find at
 * runtime). Ids are the Effect `Migrator`'s ordering; a database that has recorded an id above the newest one here was
 * written by a newer HOA and is refused (`schema-too-new`), never migrated or written to.
 */
import { Effect } from 'effect';
import { Migrator, SqlClient } from 'effect/sql';

const initial = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // A Project's identity is its id; its name is free text and not unique. Two directory Projects collide on the same
  // cwd and the same *set* of default Additional directories (`dirs_key` is the canonical key of that set).
  yield* sql`
    CREATE TABLE projects (
      id            TEXT PRIMARY KEY NOT NULL,
      name          TEXT NOT NULL,
      kind          TEXT NOT NULL CHECK (kind IN ('directory', 'workspace')),
      cwd           TEXT,
      workspace_file TEXT,
      dirs_key      TEXT NOT NULL,
      ordinal       INTEGER NOT NULL,
      pinned_at     INTEGER,
      archived_at   INTEGER,
      created_at    INTEGER NOT NULL,
      CHECK (
        (kind = 'directory' AND cwd IS NOT NULL AND workspace_file IS NULL) OR
        (kind = 'workspace' AND workspace_file IS NOT NULL)
      )
    )
  `;
  yield* sql`CREATE UNIQUE INDEX projects_directory_identity ON projects (cwd, dirs_key) WHERE kind = 'directory'`;
  yield* sql`CREATE UNIQUE INDEX projects_workspace_identity ON projects (workspace_file) WHERE kind = 'workspace'`;

  yield* sql`
    CREATE TABLE project_directories (
      project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
      ordinal    INTEGER NOT NULL,
      path       TEXT NOT NULL,
      PRIMARY KEY (project_id, ordinal)
    )
  `;

  yield* sql`
    CREATE TABLE workstreams (
      id         TEXT PRIMARY KEY NOT NULL,
      name       TEXT NOT NULL,
      archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
      ordinal    INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      default_cwd                    TEXT,
      default_additional_directories TEXT
    )
  `;

  // Tracked sessions. `project_membership` records why a null `project_id` is null (an unmatched legacy session stays
  // dormant; a projectless Workstream session is intentional) and is kept consistent with it.
  yield* sql`
    CREATE TABLE sessions (
      launch_target      TEXT NOT NULL,
      session_id         TEXT NOT NULL,
      cwd                TEXT NOT NULL,
      revision           TEXT NOT NULL,
      project_id         TEXT REFERENCES projects (id),
      workstream_id      TEXT REFERENCES workstreams (id) ON DELETE SET NULL,
      ordinal            INTEGER NOT NULL,
      pin_ordinal        INTEGER,
      workstream_ordinal INTEGER,
      project_membership TEXT NOT NULL CHECK (project_membership IN ('project', 'unmatched_legacy', 'projectless')),
      pinned_at          INTEGER,
      origin             TEXT NOT NULL CHECK (origin IN ('unknown', 'created', 'imported', 'handoff', 'fork')),
      last_activity_at   INTEGER,
      last_viewed_at     INTEGER,
      payload            TEXT NOT NULL,
      PRIMARY KEY (launch_target, session_id),
      CHECK ((project_membership = 'project') = (project_id IS NOT NULL))
    )
  `;
  yield* sql`CREATE INDEX sessions_project ON sessions (project_id)`;
  yield* sql`CREATE INDEX sessions_workstream ON sessions (workstream_id)`;

  // Write-only history for now. No foreign keys: a Spawned subagent's child is not a Tracked session.
  yield* sql`
    CREATE TABLE session_links (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      from_launch_target TEXT NOT NULL,
      from_session_id    TEXT NOT NULL,
      to_launch_target   TEXT NOT NULL,
      to_session_id      TEXT NOT NULL,
      kind               TEXT NOT NULL CHECK (kind IN ('handoff', 'subagent', 'fork')),
      handoff_mode       TEXT,
      tool_call_id       TEXT,
      created_at         INTEGER,
      UNIQUE (kind, from_launch_target, from_session_id, to_launch_target, to_session_id)
    )
  `;
  yield* sql`CREATE INDEX session_links_from ON session_links (from_launch_target, from_session_id)`;
  yield* sql`CREATE INDEX session_links_to ON session_links (to_launch_target, to_session_id)`;

  // The completion marker (`completion`).
  yield* sql`
    CREATE TABLE meta (
      key   TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    )
  `;
});

/** What cross-home import needs: sessions the user removed here stay removed, and each legacy database imports once. */
const importTracking = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE removed_sessions (
      launch_target TEXT NOT NULL,
      session_id    TEXT NOT NULL,
      removed_at    INTEGER NOT NULL,
      PRIMARY KEY (launch_target, session_id)
    )
  `;
  yield* sql`
    CREATE TABLE legacy_branch_imports (
      filename          TEXT PRIMARY KEY NOT NULL,
      status            TEXT NOT NULL CHECK (status IN ('imported', 'failed')),
      code              TEXT,
      sessions_added    INTEGER NOT NULL DEFAULT 0,
      projects_added    INTEGER NOT NULL DEFAULT 0,
      workstreams_added INTEGER NOT NULL DEFAULT 0,
      links_added       INTEGER NOT NULL DEFAULT 0,
      updated_at        INTEGER NOT NULL
    )
  `;
});

/** The folder a moved or relocated session is next reopened in; `cwd` stays the original Session cwd. */
const reopenCwd = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE sessions ADD COLUMN reopen_cwd TEXT`;
});

/** `meta` key (plus the Project id) marking a user-relocated Project, which worktree consolidation leaves alone. */
export const RELOCATED_PROJECT_KEY_PREFIX = 'relocated-project:';

const MIGRATIONS = {
  '0001_initial': initial,
  '0002_import_tracking': importTracking,
  '0003_reopen_cwd': reopenCwd,
} as const;

export const migrationLoader = Migrator.fromRecord(MIGRATIONS);

/** The schema version this build writes: the id of its newest migration. */
export const LATEST_SCHEMA_VERSION = Math.max(...Object.keys(MIGRATIONS).map(key => Number(key.split('_')[0])));
