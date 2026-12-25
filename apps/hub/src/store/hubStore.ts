/**
 * The Hub store: the hub-side implementation of every request in {@link StoreOps}. The hub owns the database, so every
 * change that touches several rows is one transaction here and clients never see SQL. After a commit it tells
 * `notify` what changed.
 */
import {
  defaultProjectName,
  isAbsoluteProjectPath,
  normalizeProjectDirectories,
  normalizeProjectPath,
  projectDirectoriesKey,
} from '@lib/hoa-home/projectPaths';
import {
  InvalidStoreRequest,
  ProjectCollision,
  RevisionConflict,
  StaleMove,
  StoreInternalError,
  StoreNotFound,
  TrackedSessionPayload,
} from '@lib/orchestration/protocol';
import type {
  ProjectMembership,
  SessionLinkKind,
  SessionOrigin,
  StoreApi,
  StoreChange,
  StoreError,
  StoreInput,
  StoreOpName,
  StoreProject,
  StoreSessionLink,
  StoreSessionRef,
  StoreTrackedSession,
  StoreWorkstream,
} from '@lib/orchestration/protocol';
import { DB_ERROR_TAG } from '@lib/orchestration/telemetryKeys';
import { Clock, Effect, Option, Schema } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';

import type { HubSql } from '../database/hubSql.ts';
import { RELOCATED_PROJECT_KEY_PREFIX } from '../database/migrations.ts';

export type WorkspaceRestamp = {
  readonly from: string;
  readonly to: string;
  readonly launchTarget: string;
  readonly projectId: string;
  readonly sessionIds: readonly string[];
};

/** After commit, report the changed rows and any Workspace restamp the live Harness must apply. */
export type StoreChangeSink = (change: StoreChange, restamp?: WorkspaceRestamp) => Effect.Effect<void>;

type ProjectRow = {
  readonly archived_at: number | null;
  readonly created_at: number;
  readonly cwd: string | null;
  readonly id: string;
  readonly kind: 'directory' | 'workspace';
  readonly name: string;
  readonly ordinal: number;
  readonly pinned_at: number | null;
  readonly workspace_file: string | null;
};

type SessionRow = {
  readonly cwd: string;
  readonly last_activity_at: number | null;
  readonly last_viewed_at: number | null;
  readonly launch_target: string;
  readonly ordinal: number;
  readonly origin: SessionOrigin;
  readonly payload: string;
  readonly pin_ordinal: number | null;
  readonly pinned_at: number | null;
  readonly project_id: string | null;
  readonly project_membership: ProjectMembership;
  readonly reopen_cwd: string | null;
  readonly revision: string;
  readonly session_id: string;
  readonly workstream_id: string | null;
  readonly workstream_ordinal: number | null;
};

type WorkstreamRow = {
  readonly archived: number;
  readonly created_at: number;
  readonly default_additional_directories: string | null;
  readonly default_cwd: string | null;
  readonly id: string;
  readonly name: string;
  readonly ordinal: number;
};

type LinkRow = {
  readonly created_at: number | null;
  readonly from_launch_target: string;
  readonly from_session_id: string;
  readonly handoff_mode: string | null;
  readonly kind: SessionLinkKind;
  readonly to_launch_target: string;
  readonly to_session_id: string;
  readonly tool_call_id: string | null;
};

const decodeDirectories = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeDirectories = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodePayload = Schema.decodeUnknownSync(Schema.fromJsonString(TrackedSessionPayload));
const encodePayload = Schema.encodeSync(Schema.fromJsonString(TrackedSessionPayload));

const sessionOf = (row: SessionRow): StoreTrackedSession => ({
  cwd: row.cwd,
  lastActivityAt: row.last_activity_at,
  lastViewedAt: row.last_viewed_at,
  launchTarget: row.launch_target,
  ordinal: row.ordinal,
  origin: row.origin,
  payload: decodePayload(row.payload),
  pinnedAt: row.pinned_at,
  pinOrdinal: row.pin_ordinal,
  projectId: row.project_id,
  projectMembership: row.project_membership,
  reopenCwd: row.reopen_cwd,
  revision: row.revision,
  sessionId: row.session_id,
  workstreamId: row.workstream_id,
  workstreamOrdinal: row.workstream_ordinal,
});

const linkOf = (row: LinkRow): StoreSessionLink => ({
  createdAt: row.created_at,
  from: { launchTarget: row.from_launch_target, sessionId: row.from_session_id },
  handoffMode: row.handoff_mode,
  kind: row.kind,
  to: { launchTarget: row.to_launch_target, sessionId: row.to_session_id },
  toolCallId: row.tool_call_id,
});

export type ImportOps = Pick<StoreApi, 'importFromPeer' | 'legacyBranchImportStatus' | 'retryLegacyBranchImports'>;

/** A store with no other home to read from (tests, in-memory fakes). */
const noImports: ImportOps = {
  importFromPeer: () => Effect.succeed({ _tag: 'unavailable', code: 'no-peer-home', source: 'prod' }),
  legacyBranchImportStatus: () => Effect.succeed({ entries: [] }),
  retryLegacyBranchImports: () => Effect.succeed({ entries: [] }),
};

const invalid = (message: string) => new InvalidStoreRequest({ message });

export const makeHubStore = (
  sql: HubSql,
  notify: StoreChangeSink,
  /** Whether the recovery backup is failing; databases that are never backed up are not. */
  backupFailing: Effect.Effect<boolean> = Effect.succeed(false),
  /** The cross-home import requests, which need the homes the hub knows (`database/importer.ts`). */
  imports: ImportOps = noImports,
) => {
  const internal = (error: SqlError) =>
    Effect.logError('Hub store query failed').pipe(
      Effect.annotateLogs({ [DB_ERROR_TAG]: error.reason._tag }),
      Effect.andThen(Effect.fail(new StoreInternalError({}))),
    );

  /** A request: decode failures never reach here (the hub validates the frame); SQL failures become the opaque `StoreInternalError`. */
  const request =
    <Name extends StoreOpName, A>(run: (input: StoreInput<Name>) => Effect.Effect<A, StoreError | SqlError>) =>
    (input: StoreInput<Name>) =>
      run(input).pipe(Effect.catchTag('SqlError', internal));

  const transact = <A, E>(effect: Effect.Effect<A, E | SqlError>) => sql.withTransaction(effect);

  // -------------------------------------------------------------------------------------------------------------------
  // Projects
  // -------------------------------------------------------------------------------------------------------------------

  // Reads that take several statements are one transaction, so another client's write never lands between them.
  const loadProjects = sql.withTransaction(
    Effect.gen(function* () {
      const rows = yield* sql<ProjectRow>`
      SELECT id, name, kind, cwd, workspace_file, ordinal, pinned_at, archived_at, created_at
      FROM projects ORDER BY ordinal
    `;
      const directories = yield* sql<{ readonly path: string; readonly project_id: string }>`
      SELECT project_id, path FROM project_directories ORDER BY project_id, ordinal
    `;
      return rows.map((row): StoreProject => ({
        additionalDirectories: directories.filter(entry => entry.project_id === row.id).map(entry => entry.path),
        archivedAt: row.archived_at,
        createdAt: row.created_at,
        cwd: row.cwd,
        id: row.id,
        kind: row.kind,
        name: row.name,
        ordinal: row.ordinal,
        pinnedAt: row.pinned_at,
        workspaceFile: row.workspace_file,
      }));
    }),
  );

  const loadProject = Effect.fnUntraced(function* (id: string) {
    const project = (yield* loadProjects).find(candidate => candidate.id === id);
    return project ?? (yield* new StoreNotFound({ entity: 'project' }));
  });

  const nextProjectOrdinal = sql<{
    readonly next: number;
  }>`SELECT coalesce(max(ordinal), 0) + 1 AS next FROM projects`.pipe(Effect.map(([row]) => row?.next ?? 1));

  const projectsChanged = (ids: readonly string[]) => notify({ ids, kind: 'projects' });

  /** The Project that already has this identity, if any (excluding `except`). */
  const findCollision = Effect.fnUntraced(function* (
    identity: { readonly cwd: string; readonly dirsKey: string } | { readonly workspaceFile: string },
    except?: string,
  ) {
    const rows =
      'workspaceFile' in identity
        ? yield* sql<ProjectRow>`SELECT id, archived_at FROM projects WHERE kind = 'workspace' AND workspace_file = ${identity.workspaceFile}`
        : yield* sql<ProjectRow>`SELECT id, archived_at FROM projects WHERE kind = 'directory' AND cwd = ${identity.cwd} AND dirs_key = ${identity.dirsKey}`;
    return rows.find(row => row.id !== except);
  });

  const collision = (row: Pick<ProjectRow, 'archived_at' | 'id'>) =>
    new ProjectCollision({ archived: row.archived_at !== null, existingProjectId: row.id });

  const insertDirectoryProject = Effect.fnUntraced(function* (
    name: string,
    cwd: string,
    directories: readonly string[],
  ) {
    const id = crypto.randomUUID();
    const now = yield* Clock.currentTimeMillis;
    const ordinal = yield* nextProjectOrdinal;
    yield* sql`
      INSERT INTO projects (id, name, kind, cwd, workspace_file, dirs_key, ordinal, created_at)
      VALUES (${id}, ${name}, 'directory', ${cwd}, NULL, ${projectDirectoriesKey(directories)}, ${ordinal}, ${now})
    `;
    for (const [index, path] of directories.entries()) {
      yield* sql`INSERT INTO project_directories (project_id, ordinal, path) VALUES (${id}, ${index}, ${path})`;
    }
    return id;
  });

  /** A unique-index violation is the database's backstop for two instances creating the same Project at once. */
  const asCollision = <A>(
    effect: Effect.Effect<A, StoreError | SqlError>,
    lookup: Effect.Effect<Option.Option<ProjectCollision>, SqlError>,
  ): Effect.Effect<A, StoreError | SqlError> =>
    effect.pipe(
      Effect.catchTag('SqlError', (error): Effect.Effect<never, StoreError | SqlError> =>
        error.reason._tag === 'UniqueViolation'
          ? lookup.pipe(
              Effect.flatMap((found): Effect.Effect<never, StoreError | SqlError> =>
                Option.isSome(found) ? Effect.fail(found.value) : Effect.fail(error),
              ),
            )
          : Effect.fail(error),
      ),
    );

  const createProject = request<'createProject', StoreProject>(input => {
    const name = input.name.trim();
    if (name === '') {
      return Effect.fail(invalid('A Project needs a name.'));
    }
    if (input._tag === 'workspace') {
      const workspaceFile = normalizeProjectPath(input.workspaceFile);
      const create: Effect.Effect<string, StoreError | SqlError> = transact(
        Effect.gen(function* () {
          const existing = yield* findCollision({ workspaceFile });
          if (existing !== undefined) {
            return yield* collision(existing);
          }
          const id = crypto.randomUUID();
          const now = yield* Clock.currentTimeMillis;
          const ordinal = yield* nextProjectOrdinal;
          yield* sql`
            INSERT INTO projects (id, name, kind, cwd, workspace_file, dirs_key, ordinal, created_at)
            VALUES (${id}, ${name}, 'workspace', NULL, ${workspaceFile}, '', ${ordinal}, ${now})
          `;
          return id;
        }),
      );
      return asCollision(
        create,
        findCollision({ workspaceFile }).pipe(Effect.map(row => Option.fromNullishOr(row).pipe(Option.map(collision)))),
      ).pipe(
        Effect.tap(id => projectsChanged([id])),
        Effect.flatMap(loadProject),
      );
    }
    const cwd = normalizeProjectPath(input.cwd);
    const directories = normalizeProjectDirectories(cwd, input.additionalDirectories);
    const dirsKey = projectDirectoriesKey(directories);
    const create: Effect.Effect<string, StoreError | SqlError> = transact(
      Effect.gen(function* () {
        const existing = yield* findCollision({ cwd, dirsKey });
        if (existing !== undefined) {
          return yield* collision(existing);
        }
        return yield* insertDirectoryProject(name, cwd, directories);
      }),
    );
    return asCollision(
      create,
      findCollision({ cwd, dirsKey }).pipe(Effect.map(row => Option.fromNullishOr(row).pipe(Option.map(collision)))),
    ).pipe(
      Effect.tap(id => projectsChanged([id])),
      Effect.flatMap(loadProject),
    );
  });

  const ensureProject = request<'ensureProject', StoreProject>(input => {
    const cwd = normalizeProjectPath(input.cwd);
    return transact(
      Effect.gen(function* () {
        const existing = yield* findCollision({ cwd, dirsKey: '' });
        if (existing !== undefined) {
          return { created: false, id: existing.id };
        }
        return { created: true, id: yield* insertDirectoryProject(defaultProjectName(cwd, 'directory'), cwd, []) };
      }),
    ).pipe(
      Effect.tap(({ created, id }) => (created ? projectsChanged([id]) : Effect.void)),
      Effect.flatMap(({ id }) => loadProject(id)),
    );
  });

  /** Changes one Project row, then answers with it. */
  const updateProject = (id: string, change: Effect.Effect<void, SqlError>) =>
    transact(
      Effect.gen(function* () {
        yield* loadProject(id);
        yield* change;
      }),
    ).pipe(Effect.andThen(projectsChanged([id])), Effect.andThen(loadProject(id)));

  const renameProject = request<'renameProject', StoreProject>(input => {
    const name = input.name.trim();
    return name === ''
      ? Effect.fail(invalid('A Project needs a name.'))
      : updateProject(input.id, sql`UPDATE projects SET name = ${name} WHERE id = ${input.id}`.pipe(Effect.asVoid));
  });

  const setProjectDirectories = request<'setProjectDirectories', StoreProject>(input =>
    transact(
      Effect.gen(function* () {
        const project = yield* loadProject(input.id);
        if (project.kind !== 'directory' || project.cwd === null) {
          return yield* invalid('Only a directory Project has Additional directories.');
        }
        const directories = normalizeProjectDirectories(project.cwd, input.additionalDirectories);
        const dirsKey = projectDirectoriesKey(directories);
        const existing = yield* findCollision({ cwd: project.cwd, dirsKey }, project.id);
        if (existing !== undefined) {
          return yield* collision(existing);
        }
        yield* sql`UPDATE projects SET dirs_key = ${dirsKey} WHERE id = ${project.id}`;
        yield* sql`DELETE FROM project_directories WHERE project_id = ${project.id}`;
        for (const [index, path] of directories.entries()) {
          yield* sql`INSERT INTO project_directories (project_id, ordinal, path) VALUES (${project.id}, ${index}, ${path})`;
        }
        return project.id;
      }),
    ).pipe(
      Effect.tap(id => projectsChanged([id])),
      Effect.flatMap(loadProject),
    ),
  );

  const setProjectWorkspaceFile = request<'setProjectWorkspaceFile', StoreProject>(input =>
    transact(
      Effect.gen(function* () {
        const project = yield* loadProject(input.id);
        const from = project.workspaceFile;
        if (project.kind !== 'workspace' || from === null) {
          return yield* invalid('Only a Workspace project has a Workspace file.');
        }
        const to = normalizeProjectPath(input.workspaceFile);
        const restamped = new Map<string, string[]>();
        if (from === to) return { project, from, to, restamped };
        const existing = yield* findCollision({ workspaceFile: to }, project.id);
        if (existing !== undefined) {
          return yield* collision(existing);
        }
        yield* sql`UPDATE projects SET workspace_file = ${to} WHERE id = ${project.id}`;
        const rows = yield* sql<SessionRow>`SELECT * FROM sessions WHERE project_id = ${project.id}`;
        for (const row of rows) {
          const payload = decodePayload(row.payload);
          if (payload.workspaceFile === from) {
            yield* sql`
              UPDATE sessions SET payload = ${encodePayload({ ...payload, workspaceFile: to })}, revision = ${crypto.randomUUID()}
              WHERE launch_target = ${row.launch_target} AND session_id = ${row.session_id}
            `;
            const ids = restamped.get(row.launch_target) ?? [];
            ids.push(row.session_id);
            restamped.set(row.launch_target, ids);
          }
        }
        return { project: { ...project, workspaceFile: to }, from, to, restamped };
      }),
    ).pipe(
      Effect.tap(({ project, from, to, restamped }) =>
        projectsChanged([project.id]).pipe(
          Effect.andThen(
            Effect.forEach(
              restamped,
              ([launchTarget, sessionIds]) =>
                notify(
                  { ids: sessionIds, kind: 'sessions', launchTargets: [launchTarget] },
                  { from, to, launchTarget, projectId: project.id, sessionIds },
                ),
              { discard: true },
            ),
          ),
        ),
      ),
      Effect.map(({ project }) => project),
    ),
  );

  const pinProject = request<'pinProject', StoreProject>(input =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap(now =>
        updateProject(
          input.id,
          sql`UPDATE projects SET pinned_at = coalesce(pinned_at, ${now}) WHERE id = ${input.id}`.pipe(Effect.asVoid),
        ),
      ),
    ),
  );

  const unpinProject = request<'unpinProject', StoreProject>(input =>
    updateProject(input.id, sql`UPDATE projects SET pinned_at = NULL WHERE id = ${input.id}`.pipe(Effect.asVoid)),
  );

  const archiveProject = request<'archiveProject', StoreProject>(input =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap(now =>
        updateProject(
          input.id,
          sql`UPDATE projects SET archived_at = coalesce(archived_at, ${now}) WHERE id = ${input.id}`.pipe(
            Effect.asVoid,
          ),
        ),
      ),
    ),
  );

  const unarchiveProject = request<'unarchiveProject', StoreProject>(input =>
    updateProject(input.id, sql`UPDATE projects SET archived_at = NULL WHERE id = ${input.id}`.pipe(Effect.asVoid)),
  );

  const listProjects = request<'listProjects', readonly StoreProject[]>(() => loadProjects);

  // -------------------------------------------------------------------------------------------------------------------
  // Tracked sessions
  // -------------------------------------------------------------------------------------------------------------------

  const selectSession = (launchTarget: string, sessionId: string) =>
    sql<SessionRow>`SELECT * FROM sessions WHERE launch_target = ${launchTarget} AND session_id = ${sessionId}`.pipe(
      Effect.map(([row]) => Option.fromNullishOr(row).pipe(Option.map(sessionOf))),
    );

  const sessionsChanged = (launchTarget: string, sessionIds: readonly string[]) =>
    notify({ ids: sessionIds, kind: 'sessions', launchTargets: [launchTarget] });
  const workstreamsChanged = (ids: readonly string[]) => notify({ ids, kind: 'workstreams' });

  const listTrackedSessions = request<'listTrackedSessions', readonly StoreTrackedSession[]>(input =>
    (input.projectIds === undefined
      ? sql<SessionRow>`SELECT * FROM sessions WHERE launch_target = ${input.launchTarget} ORDER BY rowid`
      : sql<SessionRow>`SELECT * FROM sessions WHERE launch_target = ${input.launchTarget} AND ${sql.in('project_id', input.projectIds)} ORDER BY rowid`
    ).pipe(Effect.map(rows => rows.map(sessionOf))),
  );

  const createTrackedSession = (
    input: StoreInput<'createTrackedSession'>,
    context?:
      | { readonly kind: 'handoff'; readonly source: StoreSessionRef }
      | { readonly kind: 'import'; readonly workspaceFile: string | null; readonly canCommit: () => boolean },
  ) =>
    transact(
      Effect.gen(function* () {
        const { launchTarget, record } = input;
        const existing = yield* selectSession(launchTarget, record.sessionId);
        if (Option.isSome(existing)) {
          return { created: false, session: existing.value };
        }

        let projectId: string | null = null;
        let membership: ProjectMembership = 'projectless';
        let workstreamId: string | null = input.workstreamId ?? null;
        if (input.membership._tag === 'project') {
          ({ projectId } = input.membership);
          const project = yield* loadProject(projectId);
          if (
            context?.kind === 'import' &&
            (project.archivedAt !== null || project.workspaceFile !== context.workspaceFile)
          ) {
            return yield* invalid('The Import destination Project is no longer available.');
          }
          membership = 'project';
          if (context?.kind === 'handoff') {
            const source = yield* selectSession(context.source.launchTarget, context.source.sessionId);
            workstreamId = Option.getOrUndefined(source)?.workstreamId ?? null;
          }
        } else if (input.membership._tag === 'inherit') {
          const source = yield* selectSession(input.membership.launchTarget, input.membership.sessionId);
          if (Option.isNone(source)) {
            return yield* new StoreNotFound({ entity: 'session' });
          }
          ({ projectId, projectMembership: membership } = source.value);
          workstreamId = input.workstreamId ?? source.value.workstreamId;
        }
        if (workstreamId !== null) {
          const [workstream] = yield* sql<{
            readonly id: string;
          }>`SELECT id FROM workstreams WHERE id = ${workstreamId}`;
          if (workstream === undefined) {
            return yield* new StoreNotFound({ entity: 'workstream' });
          }
        }

        const [position] = yield* sql<{ readonly next: number }>`
            SELECT count(*) AS next FROM sessions WHERE launch_target = ${launchTarget} AND cwd = ${record.cwd}
          `;
        const [member] =
          workstreamId === null
            ? [undefined]
            : yield* sql<{ readonly next: number }>`
                  SELECT coalesce(max(workstream_ordinal), 0) + 1 AS next FROM sessions WHERE workstream_id = ${workstreamId}
                `;
        if (context?.kind === 'import' && !context.canCommit()) {
          return yield* invalid('The Import can no longer be committed.');
        }
        yield* sql`
            INSERT INTO sessions (
              launch_target, session_id, cwd, revision, project_id, workstream_id, ordinal, workstream_ordinal,
              project_membership, origin, payload
            ) VALUES (
              ${launchTarget}, ${record.sessionId}, ${record.cwd}, ${crypto.randomUUID()}, ${projectId}, ${workstreamId},
              ${position?.next ?? 0}, ${member?.next ?? null}, ${membership}, ${input.origin}, ${encodePayload(record)}
            )
          `;
        // Tracking it again lifts an earlier removal, so later imports may bring it in again.
        yield* sql`DELETE FROM removed_sessions WHERE launch_target = ${launchTarget} AND session_id = ${record.sessionId}`;
        return { created: true, session: Option.getOrThrow(yield* selectSession(launchTarget, record.sessionId)) };
      }),
    ).pipe(
      Effect.catchTag('SqlError', internal),
      Effect.tap(({ created, session }) =>
        created
          ? sessionsChanged(session.launchTarget, [session.sessionId]).pipe(
              Effect.andThen(session.workstreamId === null ? Effect.void : workstreamsChanged([session.workstreamId])),
            )
          : Effect.void,
      ),
    );

  /** The conflict an update or delete with a stale `revision` reports: the row as it is now, or `null` when it is gone. */
  const staleRevision = (launchTarget: string, sessionId: string) =>
    selectSession(launchTarget, sessionId).pipe(
      Effect.flatMap(current => Effect.fail(new RevisionConflict({ current: Option.getOrNull(current) }))),
    );

  const updateTrackedSession = request<'updateTrackedSession', StoreTrackedSession>(input => {
    if (input.payload.sessionId !== input.sessionId) {
      return Effect.fail(invalid('The record is for a different session.'));
    }
    return sql<{ readonly session_id: string }>`
      UPDATE sessions SET payload = ${encodePayload(input.payload)}, cwd = ${input.payload.cwd}, revision = ${crypto.randomUUID()}
      WHERE launch_target = ${input.launchTarget} AND session_id = ${input.sessionId} AND revision = ${input.revision}
      RETURNING session_id
    `.pipe(
      Effect.flatMap(rows =>
        rows.length === 0
          ? staleRevision(input.launchTarget, input.sessionId)
          : selectSession(input.launchTarget, input.sessionId).pipe(Effect.map(Option.getOrThrow)),
      ),
      Effect.tap(session => sessionsChanged(session.launchTarget, [session.sessionId])),
    );
  });

  const deleteTrackedSession = request<'deleteTrackedSession', Record<string, never>>(input =>
    transact(
      Effect.gen(function* () {
        const rows = yield* sql<{ readonly session_id: string; readonly workstream_id: string | null }>`
          DELETE FROM sessions
          WHERE launch_target = ${input.launchTarget} AND session_id = ${input.sessionId} AND revision = ${input.revision}
          RETURNING session_id, workstream_id
        `;
        if (rows.length > 0) {
          // Remembered so a cross-home import does not bring it back.
          const now = yield* Clock.currentTimeMillis;
          yield* sql`
            INSERT OR REPLACE INTO removed_sessions (launch_target, session_id, removed_at)
            VALUES (${input.launchTarget}, ${input.sessionId}, ${now})
          `;
        }
        return rows;
      }),
    ).pipe(
      Effect.flatMap(rows =>
        rows.length === 0
          ? staleRevision(input.launchTarget, input.sessionId)
          : sessionsChanged(input.launchTarget, [input.sessionId]).pipe(
              Effect.andThen(
                rows[0]?.workstream_id == null ? Effect.void : workstreamsChanged([rows[0].workstream_id]),
              ),
              Effect.as({}),
            ),
      ),
    ),
  );

  const pinSession = request<'pinSession', StoreTrackedSession | null>(input =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap(now =>
        transact(
          Effect.gen(function* () {
            const [next] = yield* sql<{ readonly next: number }>`
              SELECT coalesce(max(pin_ordinal), 0) + 1 AS next FROM sessions WHERE launch_target = ${input.launchTarget}
            `;
            yield* sql`
              UPDATE sessions SET pinned_at = ${now}, pin_ordinal = ${next?.next ?? 1}
              WHERE launch_target = ${input.launchTarget} AND session_id = ${input.sessionId} AND pinned_at IS NULL
            `;
            return Option.getOrNull(yield* selectSession(input.launchTarget, input.sessionId));
          }),
        ),
      ),
      Effect.tap(session => (session === null ? Effect.void : sessionsChanged(input.launchTarget, [input.sessionId]))),
    ),
  );

  const unpinSessions = request<'unpinSessions', Record<string, never>>(input =>
    input.sessionIds.length === 0
      ? Effect.succeed({})
      : sql`
          UPDATE sessions SET pinned_at = NULL, pin_ordinal = NULL
          WHERE launch_target = ${input.launchTarget} AND ${sql.in('session_id', input.sessionIds)}
        `.pipe(Effect.andThen(sessionsChanged(input.launchTarget, input.sessionIds)), Effect.as({})),
  );

  const stampSession =
    (column: 'last_activity_at' | 'last_viewed_at') =>
    (input: { readonly launchTarget: string; readonly sessionId: string }) =>
      Clock.currentTimeMillis.pipe(
        Effect.flatMap(now =>
          column === 'last_activity_at'
            ? sql<{ readonly session_id: string }>`
              UPDATE sessions SET last_activity_at = ${now}
              WHERE launch_target = ${input.launchTarget} AND session_id = ${input.sessionId} RETURNING session_id
            `
            : sql<{ readonly session_id: string }>`
              UPDATE sessions SET last_viewed_at = ${now}
              WHERE launch_target = ${input.launchTarget} AND session_id = ${input.sessionId} RETURNING session_id
            `,
        ),
        Effect.tap(rows => (rows.length === 0 ? Effect.void : sessionsChanged(input.launchTarget, [input.sessionId]))),
        Effect.as({}),
      );
  const recordActivity = request<'recordActivity', Record<string, never>>(stampSession('last_activity_at'));
  const markViewed = request<'markViewed', Record<string, never>>(stampSession('last_viewed_at'));

  // -------------------------------------------------------------------------------------------------------------------
  // Relocation and bulk move
  // -------------------------------------------------------------------------------------------------------------------

  type Previewed = { readonly launchTarget: string; readonly revision: string; readonly sessionId: string };

  /** The row as the preview saw it, or `StaleMove` (rolling the whole save back). */
  const previewedSession = Effect.fnUntraced(function* (preview: Previewed) {
    const found = yield* selectSession(preview.launchTarget, preview.sessionId);
    return Option.isSome(found) && found.value.revision === preview.revision ? found.value : yield* new StaleMove({});
  });

  /** Joins `projectId` with `destination` as the Reopen cwd (none when it is the original Session cwd). */
  const saveMoved = (session: StoreTrackedSession, projectId: string, destination: string) => {
    const normalized = normalizeProjectPath(destination);
    const reopenCwd = normalized === normalizeProjectPath(session.cwd) ? null : normalized;
    return isAbsoluteProjectPath(destination)
      ? sql`
          UPDATE sessions SET project_id = ${projectId}, project_membership = 'project', reopen_cwd = ${reopenCwd},
            revision = ${crypto.randomUUID()}
          WHERE launch_target = ${session.launchTarget} AND session_id = ${session.sessionId}
        `
      : Effect.fail(invalid('A session needs an absolute folder to move to.'));
  };

  const movedSessionsChanged = (sessions: readonly Previewed[]) =>
    Effect.forEach(
      [...Map.groupBy(sessions, session => session.launchTarget)],
      ([launchTarget, members]) =>
        sessionsChanged(
          launchTarget,
          members.map(member => member.sessionId),
        ),
      { discard: true },
    );

  const relocateProject = request<'relocateProject', StoreProject>(input =>
    transact(
      Effect.gen(function* () {
        const project = yield* loadProject(input.id);
        if (project.kind !== 'directory') {
          return yield* invalid('Only a directory Project can be relocated.');
        }
        if (!isAbsoluteProjectPath(input.cwd)) {
          return yield* invalid('A Project needs an absolute folder.');
        }
        const members = yield* sql<{ readonly session_id: string }>`
          SELECT session_id FROM sessions WHERE project_id = ${project.id}
        `;
        if (project.cwd !== input.fromCwd || members.length !== input.sessions.length) {
          return yield* new StaleMove({});
        }
        const cwd = normalizeProjectPath(input.cwd);
        const dirsKey = projectDirectoriesKey(project.additionalDirectories);
        const existing = yield* findCollision({ cwd, dirsKey }, project.id);
        if (existing !== undefined) {
          return yield* collision(existing);
        }
        for (const preview of input.sessions) {
          const session = yield* previewedSession(preview);
          if (session.projectId !== project.id) {
            return yield* new StaleMove({});
          }
          yield* saveMoved(session, project.id, preview.reopenCwd);
        }
        yield* sql`UPDATE projects SET cwd = ${cwd} WHERE id = ${project.id}`;
        // The user chose this exact folder: worktree consolidation leaves the Project there (root ADR 0007).
        yield* sql`
          INSERT OR REPLACE INTO meta (key, value) VALUES (${RELOCATED_PROJECT_KEY_PREFIX + project.id}, ${cwd})
        `;
        return project.id;
      }),
    ).pipe(
      Effect.tap(id => projectsChanged([id])),
      Effect.tap(() => movedSessionsChanged(input.sessions)),
      Effect.flatMap(loadProject),
    ),
  );

  const moveSessions = request<'moveSessions', StoreProject>(input =>
    transact(
      Effect.gen(function* () {
        const { destination } = input;
        if (input.sessions.length === 0) {
          return yield* invalid('Choose at least one session to move.');
        }
        let projectId: string;
        if (destination._tag === 'project') {
          const project = yield* loadProject(destination.projectId);
          if (project.kind !== 'directory' || project.cwd !== destination.projectCwd || project.archivedAt !== null) {
            return yield* new StaleMove({});
          }
          projectId = project.id;
        } else {
          const name = destination.name.trim();
          if (name === '' || !isAbsoluteProjectPath(destination.cwd)) {
            return yield* invalid('A Project needs a name and an absolute folder.');
          }
          const cwd = normalizeProjectPath(destination.cwd);
          const existing = yield* findCollision({ cwd, dirsKey: '' });
          if (existing !== undefined) {
            return yield* collision(existing);
          }
          // The preview offered to create one because no Project was here; one with Additional directories may be now.
          const active = yield* sql`
            SELECT 1 FROM projects WHERE kind = 'directory' AND cwd = ${cwd} AND archived_at IS NULL
          `;
          if (active.length > 0) {
            return yield* new StaleMove({});
          }
          projectId = yield* insertDirectoryProject(name, cwd, []);
        }
        for (const preview of input.sessions) {
          const session = yield* previewedSession(preview);
          if (session.projectId !== preview.projectId) {
            return yield* new StaleMove({});
          }
          yield* saveMoved(session, projectId, input.cwd);
        }
        return projectId;
      }),
    ).pipe(
      Effect.tap(id => (input.destination._tag === 'create' ? projectsChanged([id]) : Effect.void)),
      Effect.tap(() => movedSessionsChanged(input.sessions)),
      Effect.flatMap(loadProject),
    ),
  );

  // -------------------------------------------------------------------------------------------------------------------
  // Session links
  // -------------------------------------------------------------------------------------------------------------------

  const recoveryBackupStatus = request<'recoveryBackupStatus', { readonly failing: boolean }>(() =>
    backupFailing.pipe(Effect.map(failing => ({ failing }))),
  );

  const recordSessionLink = request<'recordSessionLink', Record<string, never>>(input =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap(
        now => sql`
        INSERT OR IGNORE INTO session_links (
          from_launch_target, from_session_id, to_launch_target, to_session_id, kind, handoff_mode, tool_call_id, created_at
        ) VALUES (
          ${input.from.launchTarget}, ${input.from.sessionId}, ${input.to.launchTarget}, ${input.to.sessionId},
          ${input.kind}, ${input.handoffMode ?? null}, ${input.toolCallId ?? null}, ${now}
        )
      `,
      ),
      Effect.andThen(sessionsChanged(input.from.launchTarget, [input.from.sessionId])),
      Effect.andThen(sessionsChanged(input.to.launchTarget, [input.to.sessionId])),
      Effect.as({}),
    ),
  );

  const listSessionLinks = request<'listSessionLinks', readonly StoreSessionLink[]>(input =>
    sql<LinkRow>`
      SELECT * FROM session_links
      WHERE (from_launch_target = ${input.launchTarget} AND from_session_id = ${input.sessionId})
         OR (to_launch_target = ${input.launchTarget} AND to_session_id = ${input.sessionId})
      ORDER BY id
    `.pipe(Effect.map(rows => rows.map(linkOf))),
  );

  // -------------------------------------------------------------------------------------------------------------------
  // Workstreams
  // -------------------------------------------------------------------------------------------------------------------

  const loadWorkstreams = sql.withTransaction(
    Effect.gen(function* () {
      const rows =
        yield* sql<WorkstreamRow>`SELECT id, name, archived, ordinal, created_at, default_cwd, default_additional_directories
        FROM workstreams ORDER BY ordinal`;
      const members = yield* sql<{
        readonly launch_target: string;
        readonly session_id: string;
        readonly workstream_id: string;
      }>`
      SELECT workstream_id, launch_target, session_id FROM sessions
      WHERE workstream_id IS NOT NULL ORDER BY workstream_id, workstream_ordinal
    `;
      return rows.map((row): StoreWorkstream => ({
        archived: row.archived === 1,
        createdAt: row.created_at,
        defaultAdditionalDirectories:
          row.default_additional_directories === null ? [] : decodeDirectories(row.default_additional_directories),
        defaultCwd: row.default_cwd,
        id: row.id,
        name: row.name,
        ordinal: row.ordinal,
        sessions: members
          .filter(member => member.workstream_id === row.id)
          .map(member => ({ launchTarget: member.launch_target, sessionId: member.session_id })),
      }));
    }),
  );

  const loadWorkstream = Effect.fnUntraced(function* (id: string) {
    const found = (yield* loadWorkstreams).find(candidate => candidate.id === id);
    return found ?? (yield* new StoreNotFound({ entity: 'workstream' }));
  });

  const listWorkstreams = request<'listWorkstreams', readonly StoreWorkstream[]>(() => loadWorkstreams);

  const createWorkstream = request<'createWorkstream', StoreWorkstream>(input => {
    const name = input.name.trim();
    if (name === '') {
      return Effect.fail(invalid('A Workstream needs a name.'));
    }
    const id = crypto.randomUUID();
    return Clock.currentTimeMillis.pipe(
      Effect.flatMap(
        now =>
          sql`
          INSERT INTO workstreams (id, name, archived, ordinal, created_at)
          VALUES (${id}, ${name}, 0, (SELECT coalesce(max(ordinal), 0) + 1 FROM workstreams), ${now})
        `,
      ),
      Effect.andThen(workstreamsChanged([id])),
      Effect.andThen(loadWorkstream(id)),
    );
  });

  const renameWorkstream = request<'renameWorkstream', StoreWorkstream>(input => {
    const name = input.name.trim();
    return name === ''
      ? Effect.fail(invalid('A Workstream needs a name.'))
      : loadWorkstream(input.id).pipe(
          Effect.andThen(sql`UPDATE workstreams SET name = ${name} WHERE id = ${input.id}`),
          Effect.andThen(workstreamsChanged([input.id])),
          Effect.andThen(loadWorkstream(input.id)),
        );
  });

  const setWorkstreamArchived = request<'setWorkstreamArchived', StoreWorkstream>(input =>
    loadWorkstream(input.id).pipe(
      Effect.andThen(sql`UPDATE workstreams SET archived = ${input.archived ? 1 : 0} WHERE id = ${input.id}`),
      Effect.andThen(workstreamsChanged([input.id])),
      Effect.andThen(loadWorkstream(input.id)),
    ),
  );

  const setWorkstreamDefault = request<'setWorkstreamDefault', StoreWorkstream>(input =>
    loadWorkstream(input.id).pipe(
      Effect.andThen(
        Effect.gen(function* () {
          if (input.value._tag === 'none') {
            yield* sql`
              UPDATE workstreams SET default_cwd = NULL, default_additional_directories = NULL WHERE id = ${input.id}
            `;
            return;
          }
          const cwd = input.value.cwd.trim();
          if (!isAbsoluteProjectPath(cwd)) {
            return yield* invalid('A Workstream default needs an absolute folder.');
          }
          const normalized = normalizeProjectPath(cwd);
          const directories = encodeDirectories(
            normalizeProjectDirectories(normalized, input.value.additionalDirectories),
          );
          yield* sql`
            UPDATE workstreams SET default_cwd = ${normalized}, default_additional_directories = ${directories}
            WHERE id = ${input.id}
          `;
        }),
      ),
      Effect.andThen(workstreamsChanged([input.id])),
      Effect.andThen(loadWorkstream(input.id)),
    ),
  );

  /** Deleting a Workstream orphans its sessions (they return to the Sessions page). */
  const deleteWorkstream = request<'deleteWorkstream', Record<string, never>>(input =>
    transact(
      Effect.gen(function* () {
        const workstream = yield* loadWorkstream(input.id);
        // A session with no Project must be given one (`orphanSession`) first: deleting would leave it nowhere. A member
        // that joined or lost its Project after the caller looked is caught here, in the same transaction as the delete.
        const projectless =
          yield* sql`SELECT 1 FROM sessions WHERE workstream_id = ${input.id} AND project_id IS NULL LIMIT 1`;
        if (projectless.length > 0) {
          return yield* invalid(
            'This Workstream owns sessions with no Project, which would have nowhere to return to.',
          );
        }
        yield* sql`UPDATE sessions SET workstream_id = NULL, workstream_ordinal = NULL WHERE workstream_id = ${input.id}`;
        yield* sql`DELETE FROM workstreams WHERE id = ${input.id}`;
        return workstream;
      }),
    ).pipe(
      Effect.tap(workstream => workstreamsChanged([workstream.id])),
      Effect.tap(workstream =>
        Effect.forEach(
          [...new Set(workstream.sessions.map(session => session.launchTarget))],
          launchTarget =>
            sessionsChanged(
              launchTarget,
              workstream.sessions
                .filter(session => session.launchTarget === launchTarget)
                .map(session => session.sessionId),
            ),
          { discard: true },
        ),
      ),
      Effect.as({}),
    ),
  );

  /** A session belongs to at most one Workstream: adopting moves it. */
  const adoptSession = request<'adoptSession', StoreTrackedSession>(input =>
    transact(
      Effect.gen(function* () {
        yield* loadWorkstream(input.workstreamId);
        const session = yield* selectSession(input.launchTarget, input.sessionId);
        if (Option.isNone(session)) {
          return yield* new StoreNotFound({ entity: 'session' });
        }
        const previous = session.value.workstreamId;
        const [next] = yield* sql<{ readonly next: number }>`
          SELECT coalesce(max(workstream_ordinal), 0) + 1 AS next FROM sessions WHERE workstream_id = ${input.workstreamId}
        `;
        yield* sql`
          UPDATE sessions SET workstream_id = ${input.workstreamId}, workstream_ordinal = ${next?.next ?? 1}
          WHERE launch_target = ${input.launchTarget} AND session_id = ${input.sessionId}
        `;
        return { adopted: Option.getOrThrow(yield* selectSession(input.launchTarget, input.sessionId)), previous };
      }),
    ).pipe(
      Effect.tap(({ previous }) =>
        workstreamsChanged(previous === null ? [input.workstreamId] : [previous, input.workstreamId]),
      ),
      Effect.tap(() => sessionsChanged(input.launchTarget, [input.sessionId])),
      Effect.map(({ adopted }) => adopted),
    ),
  );

  const orphanSession = request<'orphanSession', StoreTrackedSession | null>(input =>
    transact(
      Effect.gen(function* () {
        const session = yield* selectSession(input.launchTarget, input.sessionId);
        if (Option.isNone(session) || session.value.workstreamId === null) {
          return { orphaned: Option.getOrNull(session), previous: null };
        }
        if (session.value.projectId === null) {
          // No Project to return under: the caller names one (it must exist), set in the same transaction.
          if (input.projectId === undefined) {
            return yield* invalid('A session with no Project needs a Project to return to before it is orphaned.');
          }
          const project = yield* loadProject(input.projectId);
          yield* sql`
            UPDATE sessions
            SET workstream_id = NULL, workstream_ordinal = NULL, project_id = ${project.id}, project_membership = 'project'
            WHERE launch_target = ${input.launchTarget} AND session_id = ${input.sessionId}
          `;
        } else {
          yield* sql`
            UPDATE sessions SET workstream_id = NULL, workstream_ordinal = NULL
            WHERE launch_target = ${input.launchTarget} AND session_id = ${input.sessionId}
          `;
        }
        return {
          orphaned: Option.getOrNull(yield* selectSession(input.launchTarget, input.sessionId)),
          previous: session.value.workstreamId,
        };
      }),
    ).pipe(
      Effect.tap(({ previous }) =>
        previous === null
          ? Effect.void
          : workstreamsChanged([previous]).pipe(Effect.andThen(sessionsChanged(input.launchTarget, [input.sessionId]))),
      ),
      Effect.map(({ orphaned }) => orphaned),
    ),
  );

  const api = {
    adoptSession,
    archiveProject,
    createProject,
    createTrackedSession,
    createWorkstream,
    deleteTrackedSession,
    deleteWorkstream,
    ensureProject,
    ...imports,
    listProjects,
    listSessionLinks,
    listTrackedSessions,
    listWorkstreams,
    markViewed,
    moveSessions,
    orphanSession,
    pinProject,
    pinSession,
    recordActivity,
    recordSessionLink,
    recoveryBackupStatus,
    relocateProject,
    renameProject,
    renameWorkstream,
    setProjectDirectories,
    setProjectWorkspaceFile,
    setWorkstreamArchived,
    setWorkstreamDefault,
    unarchiveProject,
    unpinProject,
    unpinSessions,
    updateTrackedSession,
  } satisfies StoreApi;
  return {
    ...api,
    selectTrackedSession: (launchTarget: string, sessionId: string) =>
      selectSession(launchTarget, sessionId).pipe(Effect.catchTag('SqlError', internal)),
  };
};

/** The hub-side lookup an agent's caller needs without any connected UI: a Tracked session's Project and Workstream (#569). */
export const findTrackedSession = (sql: HubSql, launchTarget: string, sessionId: string) =>
  sql<{ readonly project_id: string | null; readonly workstream_id: string | null }>`
    SELECT project_id, workstream_id FROM sessions WHERE launch_target = ${launchTarget} AND session_id = ${sessionId}
  `.pipe(
    Effect.map(([row]) =>
      Option.fromNullishOr(row).pipe(
        Option.map(found => ({ projectId: found.project_id, workstreamId: found.workstream_id })),
      ),
    ),
  );
