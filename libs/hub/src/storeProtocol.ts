/**
 * The Hub store: typed requests over the hub's `/clients` WebSocket for the state the hub's database owns (Projects,
 * Tracked sessions, Pins, Workstreams, Session links). Every request carries an id and gets one typed response (a value
 * or a typed error); after each commit the hub pushes a `storeChanged` notification naming what changed. No Node
 * imports: Harness WebViews import this through `@lib/hub/protocol`.
 *
 * Adding a request: add its entry to {@link StoreOps} and a handler in the hub's `store/hubStore.ts`; the frame, the
 * dispatch and both typed APIs follow from the table.
 */
import { Schema } from 'effect';
import type { Effect } from 'effect';

// ---------------------------------------------------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------------------------------------------------

export const ProjectKind = Schema.Literals(['directory', 'workspace']);
export type ProjectKind = typeof ProjectKind.Type;

/** Where a Tracked session came from. `unknown` for legacy rows that cannot be classified. */
export const SessionOrigin = Schema.Literals(['unknown', 'created', 'imported', 'handoff', 'fork']);
export type SessionOrigin = typeof SessionOrigin.Type;

/**
 * Why `projectId` is set or null: `project`, an unmatched legacy session (stays dormant; a future No Folder view must not
 * treat it as projectless), or an intentionally `projectless` (Workstream) session. Consistent with `projectId` by
 * construction.
 */
export const ProjectMembership = Schema.Literals(['project', 'unmatched_legacy', 'projectless']);
export type ProjectMembership = typeof ProjectMembership.Type;

export const SessionLinkKind = Schema.Literals(['handoff', 'subagent', 'fork']);
export type SessionLinkKind = typeof SessionLinkKind.Type;

export const StoreProject = Schema.Struct({
  /** A directory Project's default Additional directories, in display order; always empty for a Workspace project. */
  additionalDirectories: Schema.Array(Schema.String),
  archivedAt: Schema.NullOr(Schema.Number),
  createdAt: Schema.Number,
  /** Required for a directory Project, null for a Workspace project. */
  cwd: Schema.NullOr(Schema.String),
  /** Stable: unchanged by renames and edits to the Additional directories. */
  id: Schema.String,
  kind: ProjectKind,
  /** Free text, not unique. */
  name: Schema.String,
  ordinal: Schema.Number,
  pinnedAt: Schema.NullOr(Schema.Number),
  workspaceFile: Schema.NullOr(Schema.String),
});
export type StoreProject = typeof StoreProject.Type;

/** The Tracked session record as the app writes it: open shape (`_meta.archived`, handoff lineage …), keyed by `cwd` and `sessionId`. */
export const TrackedSessionPayload = Schema.StructWithRest(
  Schema.Struct({ cwd: Schema.String, sessionId: Schema.String }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export type TrackedSessionPayload = typeof TrackedSessionPayload.Type;

export const StoreTrackedSession = Schema.Struct({
  cwd: Schema.String,
  lastActivityAt: Schema.NullOr(Schema.Number),
  lastViewedAt: Schema.NullOr(Schema.Number),
  launchTarget: Schema.String,
  /** What created the session. */
  origin: SessionOrigin,
  /** The record as the app stores it. */
  payload: TrackedSessionPayload,
  pinnedAt: Schema.NullOr(Schema.Number),
  pinOrdinal: Schema.NullOr(Schema.Number),
  projectId: Schema.NullOr(Schema.String),
  projectMembership: ProjectMembership,
  /** The **Reopen cwd**: the folder the next reopen asks for instead of `cwd` (the original Session cwd); null: `cwd`. */
  reopenCwd: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Opaque and never reused across row incarnations; changes on every payload update. Updates and deletes must send the last one read. */
  revision: Schema.String,
  ordinal: Schema.Number,
  sessionId: Schema.String,
  workstreamId: Schema.NullOr(Schema.String),
  workstreamOrdinal: Schema.NullOr(Schema.Number),
});
export type StoreTrackedSession = typeof StoreTrackedSession.Type;

export const StoreSessionRef = Schema.Struct({ launchTarget: Schema.String, sessionId: Schema.String });
export type StoreSessionRef = typeof StoreSessionRef.Type;

export const StoreWorkstream = Schema.Struct({
  archived: Schema.Boolean,
  createdAt: Schema.Number,
  /** Copy of the cwd and Additional directories new sessions in the Workstream start in; `null` when none (never a link to a Project). */
  defaultAdditionalDirectories: Schema.Array(Schema.String),
  defaultCwd: Schema.NullOr(Schema.String),
  id: Schema.String,
  name: Schema.String,
  ordinal: Schema.Number,
  /** The Workstream's sessions in member order; spans launch targets. */
  sessions: Schema.Array(StoreSessionRef),
});
export type StoreWorkstream = typeof StoreWorkstream.Type;

export const StoreSessionLink = Schema.Struct({
  createdAt: Schema.NullOr(Schema.Number),
  from: StoreSessionRef,
  handoffMode: Schema.NullOr(Schema.String),
  kind: SessionLinkKind,
  to: StoreSessionRef,
  toolCallId: Schema.NullOr(Schema.String),
});
export type StoreSessionLink = typeof StoreSessionLink.Type;

/** Which Project and Workstream a new Tracked session belongs to. `inherit` copies both from the source session (Handoff target, in-app fork). */
export const StoreMembershipInput = Schema.Union([
  Schema.TaggedStruct('project', { projectId: Schema.String }),
  Schema.TaggedStruct('projectless', {}),
  Schema.TaggedStruct('inherit', { launchTarget: Schema.String, sessionId: Schema.String }),
]);
export type StoreMembershipInput = typeof StoreMembershipInput.Type;

// ---------------------------------------------------------------------------------------------------------------------
// Cross-home import (root ADR 0008). Closed codes and counts only: never a path.

export const ImportFailureCode = Schema.Literals([
  'no-peer-home',
  'source-not-found',
  'source-busy',
  'schema-too-new',
  'database-damaged',
  'database-incomplete',
  'incompatible-hub',
  'snapshot-failed',
]);
export type ImportFailureCode = typeof ImportFailureCode.Type;

const ImportSource = Schema.Literals(['prod', 'dev']);

export const PeerImportResult = Schema.Union([
  Schema.TaggedStruct('imported', {
    linksAdded: Schema.Number,
    projectsAdded: Schema.Number,
    sessionsAdded: Schema.Number,
    sessionsSkippedExisting: Schema.Number,
    sessionsSkippedRemoved: Schema.Number,
    source: ImportSource,
    sourceState: Schema.Literals(['running', 'stopped']),
    workstreamsAdded: Schema.Number,
  }),
  Schema.TaggedStruct('unavailable', { code: ImportFailureCode, source: ImportSource }),
]);
export type PeerImportResult = typeof PeerImportResult.Type;

export const LegacyBranchImportEntry = Schema.Struct({
  code: Schema.NullOr(ImportFailureCode),
  filename: Schema.String,
  linksAdded: Schema.Number,
  projectsAdded: Schema.Number,
  sessionsAdded: Schema.Number,
  status: Schema.Literals(['imported', 'failed']),
  updatedAt: Schema.Number,
  workstreamsAdded: Schema.Number,
});
export type LegacyBranchImportEntry = typeof LegacyBranchImportEntry.Type;

export const LegacyBranchImportReport = Schema.Struct({ entries: Schema.Array(LegacyBranchImportEntry) });
export type LegacyBranchImportReport = typeof LegacyBranchImportReport.Type;

// ---------------------------------------------------------------------------------------------------------------------
// Typed errors
// ---------------------------------------------------------------------------------------------------------------------

/** Another Project has the same cwd and the same set of Additional directories (or the same Workspace file). `archived`: the match is archived, so the user can be offered Unarchive. */
export class ProjectCollision extends Schema.TaggedError<ProjectCollision>()('ProjectCollision', {
  archived: Schema.Boolean,
  existingProjectId: Schema.String,
}) {
  /** What the user is told. */
  override get message(): string {
    return this.archived
      ? 'An archived Project with the same folder and Additional directories already exists. Unarchive it instead.'
      : 'A Project with the same folder and Additional directories already exists.';
  }
}

export class StoreNotFound extends Schema.TaggedError<StoreNotFound>()('StoreNotFound', {
  entity: Schema.Literals(['project', 'session', 'workstream']),
}) {
  override get message(): string {
    return `This ${this.entity} no longer exists.`;
  }
}

/** The row changed or was deleted since it was read. `current` is the row now (null: it was deleted), so the client can rebase. */
export class RevisionConflict extends Schema.TaggedError<RevisionConflict>()('RevisionConflict', {
  current: Schema.NullOr(StoreTrackedSession),
}) {
  override get message(): string {
    return 'This session was changed in another window.';
  }
}

/** A Project relocation or session move was previewed against rows that have changed since; nothing was saved. */
export class StaleMove extends Schema.TaggedError<StaleMove>()('StaleMove', {}) {
  override get message(): string {
    return 'Sessions or Projects changed since this preview. Close it and review the move again.';
  }
}

/** The request did not decode, or broke a rule no client should send. `message` never carries stored data. */
export class InvalidStoreRequest extends Schema.TaggedError<InvalidStoreRequest>()('InvalidStoreRequest', {
  message: Schema.String,
}) {}

/** The hub's database is not open (starting, or failed with a startup code). */
export class StoreNotReady extends Schema.TaggedError<StoreNotReady>()('StoreNotReady', {}) {
  override get message(): string {
    return 'HOA state is unavailable right now.';
  }
}

/** The database's schema is newer than this hub understands. */
export class StoreSchemaTooNew extends Schema.TaggedError<StoreSchemaTooNew>()('StoreSchemaTooNew', {}) {
  override get message(): string {
    return 'The HOA database was written by a newer HOA. Update this app.';
  }
}

/** An unexpected hub-side failure; the details are in the hub's log, never on the wire. */
export class StoreInternalError extends Schema.TaggedError<StoreInternalError>()('StoreInternalError', {}) {
  override get message(): string {
    return 'HOA state could not be changed. See the hub log.';
  }
}

export const StoreError = Schema.Union([
  ProjectCollision,
  StoreNotFound,
  RevisionConflict,
  StaleMove,
  InvalidStoreRequest,
  StoreNotReady,
  StoreSchemaTooNew,
  StoreInternalError,
]);
export type StoreError = typeof StoreError.Type;

// ---------------------------------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------------------------------

const op = <const Input extends Schema.Top, const Output extends Schema.Top>(input: Input, output: Output) => ({
  input,
  output,
});

const NoInput = Schema.Struct({});
const Ack = Schema.Struct({});
const ProjectId = Schema.Struct({ id: Schema.String });
const MaybeSession = Schema.NullOr(StoreTrackedSession);

/** A Tracked session as a move's preview saw it: a changed `revision` makes the preview stale. */
const PreviewedSession = { launchTarget: Schema.String, revision: Schema.String, sessionId: Schema.String };

/** Every request: its input and output schemas. */
export const StoreOps = {
  // Cross-home import (root ADR 0008), implemented by `database/importer.ts`.
  /** Pulls the other profile's Projects, Workstreams, Tracked sessions and links; only ever adds. */
  importFromPeer: op(NoInput, PeerImportResult),
  legacyBranchImportStatus: op(NoInput, LegacyBranchImportReport),
  /** Imports every legacy branch database not yet imported (HOA Dev only; elsewhere answers with the status). */
  retryLegacyBranchImports: op(NoInput, LegacyBranchImportReport),

  // Projects. Archive replaces Stop tracking; no request deletes one (only the hub's temporary worktree consolidation merges Projects, #645), and a client drops an id that disappears from the list.
  archiveProject: op(ProjectId, StoreProject),
  createProject: op(
    Schema.Union([
      Schema.TaggedStruct('directory', {
        additionalDirectories: Schema.Array(Schema.String),
        cwd: Schema.String,
        name: Schema.String,
      }),
      Schema.TaggedStruct('workspace', { name: Schema.String, workspaceFile: Schema.String }),
    ]),
    StoreProject,
  ),
  /** Get-or-create the directory Project with this cwd and no Additional directories; idempotent, and an archived match counts as existing (returned unchanged). */
  ensureProject: op(Schema.Struct({ cwd: Schema.String }), StoreProject),
  listProjects: op(NoInput, Schema.Array(StoreProject)),
  pinProject: op(ProjectId, StoreProject),
  /**
   * Saves a bulk move in one transaction: each session joins the destination Project (created here when asked) with `cwd`
   * as its Reopen cwd. `StaleMove` when a session or the destination differs from the preview.
   */
  moveSessions: op(
    Schema.Struct({
      cwd: Schema.String,
      destination: Schema.Union([
        Schema.TaggedStruct('project', { projectCwd: Schema.String, projectId: Schema.String }),
        Schema.TaggedStruct('create', { cwd: Schema.String, name: Schema.String }),
      ]),
      sessions: Schema.Array(Schema.Struct({ ...PreviewedSession, projectId: Schema.NullOr(Schema.String) })),
    }),
    StoreProject,
  ),
  /**
   * Re-roots a directory Project (same id) and saves each member's Reopen cwd, in one transaction. `sessions` must be
   * exactly its members as previewed, else `StaleMove`.
   */
  relocateProject: op(
    Schema.Struct({
      cwd: Schema.String,
      fromCwd: Schema.String,
      id: Schema.String,
      sessions: Schema.Array(Schema.Struct({ ...PreviewedSession, reopenCwd: Schema.String })),
    }),
    StoreProject,
  ),
  /**
   * Clears a session's Reopen cwd, leaving its Project and Workstream. No folder is checked. `StaleMove` when the session
   * is gone or its `revision` changed.
   */
  restoreSessionCwd: op(Schema.Struct(PreviewedSession), StoreTrackedSession),
  renameProject: op(Schema.Struct({ id: Schema.String, name: Schema.String }), StoreProject),
  setProjectDirectories: op(
    Schema.Struct({ additionalDirectories: Schema.Array(Schema.String), id: Schema.String }),
    StoreProject,
  ),
  /** Points a Workspace project at another Workspace file (re-pick), keeping its id and sessions. */
  setProjectWorkspaceFile: op(Schema.Struct({ id: Schema.String, workspaceFile: Schema.String }), StoreProject),
  unarchiveProject: op(ProjectId, StoreProject),
  unpinProject: op(ProjectId, StoreProject),

  /** Whether the latest recovery backup failed (its one copy in `<HOA home>/sql-backups`). A boolean only: the failure message can name a path. */
  recoveryBackupStatus: op(NoInput, Schema.Struct({ failing: Schema.Boolean })),

  // Tracked sessions.
  /** Create-if-absent: an existing row comes back unchanged with `created: false`. */
  createTrackedSession: op(
    Schema.Struct({
      launchTarget: Schema.String,
      membership: StoreMembershipInput,
      origin: SessionOrigin,
      record: TrackedSessionPayload,
      workstreamId: Schema.optionalKey(Schema.String),
    }),
    Schema.Struct({ created: Schema.Boolean, session: StoreTrackedSession }),
  ),
  /** Fails with `RevisionConflict` unless `revision` is the row's current one. */
  deleteTrackedSession: op(
    Schema.Struct({ launchTarget: Schema.String, revision: Schema.String, sessionId: Schema.String }),
    Ack,
  ),
  /** Pins come back on the rows. `projectIds` limits the rows to those Projects. */
  listTrackedSessions: op(
    Schema.Struct({ launchTarget: Schema.String, projectIds: Schema.optionalKey(Schema.Array(Schema.String)) }),
    Schema.Array(StoreTrackedSession),
  ),
  /** Pins a session without touching its payload; null when it is not tracked. */
  pinSession: op(StoreSessionRef, MaybeSession),
  /** Writes `last_activity_at = now`. */
  recordActivity: op(StoreSessionRef, Ack),
  /** Writes `last_viewed_at = now`. */
  markViewed: op(StoreSessionRef, Ack),
  unpinSessions: op(Schema.Struct({ launchTarget: Schema.String, sessionIds: Schema.Array(Schema.String) }), Ack),
  /** Fails with `RevisionConflict` unless `revision` is the row's current one. */
  updateTrackedSession: op(
    Schema.Struct({
      launchTarget: Schema.String,
      payload: TrackedSessionPayload,
      revision: Schema.String,
      sessionId: Schema.String,
    }),
    StoreTrackedSession,
  ),

  // Session links (history only).
  listSessionLinks: op(StoreSessionRef, Schema.Array(StoreSessionLink)),
  recordSessionLink: op(
    Schema.Struct({
      from: StoreSessionRef,
      handoffMode: Schema.optionalKey(Schema.String),
      kind: SessionLinkKind,
      to: StoreSessionRef,
      toolCallId: Schema.optionalKey(Schema.String),
    }),
    Ack,
  ),

  // Workstreams. A session belongs to at most one Workstream, by construction.
  adoptSession: op(
    Schema.Struct({ launchTarget: Schema.String, sessionId: Schema.String, workstreamId: Schema.String }),
    StoreTrackedSession,
  ),
  createWorkstream: op(Schema.Struct({ name: Schema.String }), StoreWorkstream),
  deleteWorkstream: op(ProjectId, Ack),
  listWorkstreams: op(NoInput, Schema.Array(StoreWorkstream)),
  /**
   * Null when the session is not tracked. A session with no Project has nowhere to return to, so the caller names the
   * Project it returns under (`projectId`, checked to exist, set in the same transaction); a session that has a Project
   * keeps it and ignores `projectId`.
   */
  orphanSession: op(
    Schema.Struct({
      launchTarget: Schema.String,
      projectId: Schema.optionalKey(Schema.String),
      sessionId: Schema.String,
    }),
    MaybeSession,
  ),
  renameWorkstream: op(Schema.Struct({ id: Schema.String, name: Schema.String }), StoreWorkstream),
  setWorkstreamArchived: op(Schema.Struct({ archived: Schema.Boolean, id: Schema.String }), StoreWorkstream),
  /** Sets (`directories`) or clears (`none`) the default cwd and Additional directories; existing sessions are never touched. */
  setWorkstreamDefault: op(
    Schema.Struct({
      id: Schema.String,
      value: Schema.Union([
        Schema.TaggedStruct('none', {}),
        Schema.TaggedStruct('directories', {
          additionalDirectories: Schema.Array(Schema.String),
          cwd: Schema.String,
        }),
      ]),
    }),
    StoreWorkstream,
  ),
} as const;

export type StoreOpName = keyof typeof StoreOps;
export const STORE_OP_NAMES = Object.keys(StoreOps) as readonly StoreOpName[];
export type StoreInput<Name extends StoreOpName> = (typeof StoreOps)[Name]['input']['Type'];
export type StoreOutput<Name extends StoreOpName> = (typeof StoreOps)[Name]['output']['Type'];

/** One function per request: what the hub implements and what a client calls. */
export type StoreApi = {
  readonly [Name in StoreOpName]: (input: StoreInput<Name>) => Effect.Effect<StoreOutput<Name>, StoreError>;
};

// ---------------------------------------------------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------------------------------------------------

/** What changed, by entity kind: `ids` are Project / Workstream ids, or session ids with the `launchTargets` they are under. */
export const StoreChange = Schema.Struct({
  ids: Schema.Array(Schema.String),
  kind: Schema.Literals(['backup', 'legacyImports', 'projects', 'sessions', 'workstreams']),
  launchTargets: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type StoreChange = typeof StoreChange.Type;

/** Client → hub. `input` is decoded against the named request's schema once the envelope has an id to answer. */
export const StoreRequestFrame = Schema.Struct({
  input: Schema.Unknown,
  op: Schema.Literals(STORE_OP_NAMES),
  requestId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  type: Schema.Literal('store'),
});
export type StoreRequestFrame = typeof StoreRequestFrame.Type;

/** Hub → client, exactly one per request frame (also for a frame that did not decode, with an empty id when it had none). */
export const StoreResponseFrame = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    requestId: Schema.String,
    type: Schema.Literal('storeResponse'),
    value: Schema.Unknown,
  }),
  Schema.Struct({
    error: StoreError,
    ok: Schema.Literal(false),
    requestId: Schema.String,
    type: Schema.Literal('storeResponse'),
  }),
]);
export type StoreResponseFrame = typeof StoreResponseFrame.Type;

/** Hub → every connected client, after each commit. */
export const StoreChangedFrame = Schema.Struct({
  change: StoreChange,
  type: Schema.Literal('storeChanged'),
});
export type StoreChangedFrame = typeof StoreChangedFrame.Type;
