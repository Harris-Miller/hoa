import { Schema } from 'effect';

import { HANDOFF_MODES } from './UserSettings.ts';

/** One end of a **Handoff lineage** link: the other session and the Handoff mode that created the target. */
export const HandoffLinkSchema = Schema.Struct({
  launchTarget: Schema.String,
  mode: Schema.Literals(HANDOFF_MODES),
  sessionId: Schema.String,
  /** Source side only: the `submit_handoff` tool call whose "Handed off" marker this target was created from. */
  toolCallId: Schema.optionalKey(Schema.String),
});

/** One Tracked session: the session/list row snapshot (open rest keeps `_meta`, incl. the app-owned `archived` flag). */
export const TrackedSessionRecordSchema = Schema.StructWithRest(
  Schema.Struct({
    /** Absolute directories handed to the Agent beyond `cwd` (Additional directories); absent when none. */
    additionalDirectories: Schema.optionalKey(Schema.Array(Schema.String)),
    configValues: Schema.optionalKey(Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Boolean]))),
    cwd: Schema.String,
    /** The user edited the Additional directories: that list wins over a re-read of the Workspace file on activation. */
    directoriesEdited: Schema.optionalKey(Schema.Literal(true)),
    /** Handoff lineage on a target session: the source it was created from. */
    handoffFrom: Schema.optionalKey(HandoffLinkSchema),
    /** Handoff lineage on a source session: every target created from it (append-only). */
    handoffTo: Schema.optionalKey(Schema.Array(HandoffLinkSchema)),
    sessionId: Schema.String,
    /** System prompt snapshot: the exact text appended to the Provider's system prompt at creation, and its display name. Re-sent on load/resume. */
    systemPrompt: Schema.optionalKey(Schema.Struct({ name: Schema.String, text: Schema.String })),
    title: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
    updatedAt: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
    /** The `.code-workspace` file the Additional directories came from; never sent to the Agent. */
    workspaceFile: Schema.optionalKey(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export type TrackedSessionRecord = typeof TrackedSessionRecordSchema.Type;

/** Records grouped by session cwd; each change touches one record (merge-on-write). */
export const TrackedSessionsDocumentSchema = Schema.Struct({
  cwds: Schema.Record(Schema.String, Schema.Array(TrackedSessionRecordSchema)),
});
export type TrackedSessionsDocument = typeof TrackedSessionsDocumentSchema.Type;
export const emptyTrackedSessions: TrackedSessionsDocument = { cwds: {} };
export const TrackedSessionsDocumentJsonString = Schema.fromJsonString(TrackedSessionsDocumentSchema, { space: 2 });
