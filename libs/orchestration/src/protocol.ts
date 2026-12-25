/**
 * Wire contract between the hub and its Harness clients (`/clients` WebSocket), the tool argument schemas both sides
 * decode with, and the constants they share. No Node imports: Harness WebViews import this through `@lib/orchestration/protocol`.
 */
import { CreateElicitationResponseBody, ListSessionsResponse, SessionInfo, StopReason } from '@lib/effect-acp';
import { HANDOFF_MODES, ProviderDistributionSchema } from '@lib/hoa-home';
import { Schema } from 'effect';

import { DirectoryEditRefusal } from './harness/sessionDirectories.ts';
import { SessionSystemPromptSchema } from './harness/sessionSystemPrompt.ts';
import {
  PatchSettingsFrame,
  PatchSettingsResult,
  SettingsChangedFrame,
  SettingsChunkFrame,
} from './settingsProtocol.ts';
import { StoreChangedFrame, StoreRequestFrame, StoreResponseFrame } from './storeProtocol.ts';
import {
  FeedAckFrame,
  FeedChunkFrame,
  SelectionFrame,
  SessionKey,
  SubscribeFrame,
  UnsubscribeFrame,
  WindowRestoredFrame,
} from './syncProtocol.ts';

export * from './settingsProtocol.ts';
export * from './storeProtocol.ts';
export * from './syncFeeds.ts';
export * from './syncProtocol.ts';

export const HUB_APP_ID = 'hoa-hub';
/** Bumped on any incompatible change to `/clients` messages or tool schemas; a mismatch is refused, never half-working. */
export const PROTOCOL_VERSION = 9;
/**
 * Cap on one `/clients` frame, in bytes: a Hub store read returns a whole entity kind per request. `/mcp` request bodies stay
 * at 1 MiB. Per-entity paging with cursors is the fix if a payload ever outgrows this (root ADR 0006).
 */
export const MAX_CLIENT_FRAME_BYTES = 16 * 1024 * 1024;
export const DEFAULT_HUB_PORT = 47821;
export const DEFAULT_DEV_HUB_PORT = 47822;
export const HUB_HOST = '127.0.0.1';
/** Distinctive on purpose: Codex skips injected servers whose name already exists in the user's own config. */
export const MCP_SERVER_NAME = 'hoa-hub';
/** Discovery file under the HOA home (`~/.hoa`), written by the hub after it binds, readable only by the owner. */
export const DISCOVERY_FILENAME = 'hub.json';
export const DEV_DISCOVERY_FILENAME = 'hub-dev.json';
/** Which build a hub serves: each has its own HOA home, port and discovery file (root ADR 0008). */
export const HubProfile = Schema.Literals(['prod', 'dev']);
export type HubProfile = typeof HubProfile.Type;

/** The database's file name in either HOA home. */
export const PRODUCTION_DATABASE_FILE = 'hoa.sqlite';
/** A per-branch database an earlier HOA left in `~/.hoa`. Never created any more; HOA Dev imports them. */
export const LegacyBranchDatabaseFile = Schema.String.check(
  Schema.isPattern(/^hoa-[a-z0-9]+(?:-[a-z0-9]+)*\.sqlite$/u),
);

export const discoveryFilename = (target: HubProfile) =>
  target === 'dev' ? DEV_DISCOVERY_FILENAME : DISCOVERY_FILENAME;

/**
 * Why a hub that bound its port could not open its database: a closed enum, never a path or message, because `/health`
 * is unauthenticated with CORS `*` (ADR 0003, root ADR 0002). The client builds the human message from the code and the
 * paths it already knows.
 */
export const StartupCode = Schema.Literals([
  'schema-too-new',
  'database-damaged',
  'database-in-use',
  'database-missing-backup-exists',
  'migration-failed',
  'database-incomplete',
  'home-unwritable',
  'database-unavailable',
  'settings-unavailable',
]);
export type StartupCode = typeof StartupCode.Type;

/**
 * A non-secret, path-free identifier for a profile's database, from the profile and file name only: a 64-bit polynomial
 * hash as 16 hex digits. Both homes hold `hoa.sqlite`, so the profile is what lets a client tell which hub answers on a
 * port without the hub ever sending a path. Pure TypeScript so the hub and the WebViews compute the same value.
 */
export const databaseIdentity = (databaseFileName: string, profile: HubProfile = 'prod'): string => {
  const modulus = 2n ** 64n;
  let hash = 14_695_981_039_346_656_037n;
  for (const byte of new TextEncoder().encode(`${profile}:${databaseFileName}`)) {
    hash = (hash * 1_099_511_628_211n + BigInt(byte) + 1n) % modulus;
  }
  return hash.toString(16).padStart(16, '0');
};

export const HealthPayload = Schema.Struct({
  app: Schema.Literal(HUB_APP_ID),
  /** Absent while `ready` is true. */
  code: Schema.optionalKey(StartupCode),
  databaseIdentity: Schema.String,
  /** Lets a client tell this hub's discovery file from one a crashed predecessor left behind. */
  pid: Schema.Number,
  protocolVersion: Schema.Number,
  /** False while the hub is opening, migrating or importing its database, or after startup failed (then `code` says why). */
  ready: Schema.Boolean,
});
export type HealthPayload = typeof HealthPayload.Type;

export const Discovery = Schema.Struct({
  /** Names the database this hub owns (see {@link databaseIdentity}), so a client can tell hubs on a shared port apart. */
  databaseIdentity: Schema.String,
  pid: Schema.Number,
  port: Schema.Number,
  protocolVersion: Schema.Number,
  secret: Schema.String,
});
export type Discovery = typeof Discovery.Type;

/** Which kind of Harness a `/clients` connection is (handshake `clientKind`); lets later tools pick a target client. */
export const ClientKind = Schema.Literals(['desktop', 'vscode', 'test']);
export type ClientKind = typeof ClientKind.Type;

/**
 * The connecting app instance's id (handshake `appSessionId`; not an ACP session id). Validated to a UUID-like shape
 * because it lands on hub telemetry, which must never carry free text (root ADR 0002).
 */
export const AppSessionId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{1,64}$/));

// ---------------------------------------------------------------------------------------------------------------------
// Tools. The hub advertises these to agents and forwards calls verbatim; the Harness decodes `args` with the same schema.
// Adding a tool: add its argument, success and failure schemas here, a `Tool.make` entry in the hub's `tools.ts`, and a
// Harness handler. The Harness answers with a structured `result` (`toolResult`), which the hub validates against them.
// ---------------------------------------------------------------------------------------------------------------------

/** Far above any real handoff; the limit is on all handoff fields together, and an oversize one comes back to the agent as invalid params instead of a 413. */
export const MAX_HANDOFF_DOCUMENT_CHARS = 100_000;

/** Cap on a subagent task (request bodies are capped at 1 MiB) and on the result text sent back to an agent. */
export const MAX_SUBAGENT_TEXT_CHARS = 100_000;

const HANDOFF_FIELD_DESCRIPTIONS = {
  artifacts:
    'Optional. Specs, plans, ADRs, issues, PRs, commits, diffs and files the next agent should read, one path or URL per line. Reference them here instead of duplicating their content.',
  currentState: 'Required. Where the work stands now: what is done, what is in progress, what is broken.',
  decisions: 'Optional. Decisions already made and why, so the next agent does not re-litigate them.',
  goal: 'Required. What the work is trying to achieve.',
  nextSteps: 'Required. What the next agent should do first, in order.',
  notes: 'Optional. Anything else the next agent needs that fits no other field.',
  openQuestions: 'Optional. Unresolved questions or risks the next agent or the user must settle.',
} as const;

const requiredText = (field: keyof typeof HANDOFF_FIELD_DESCRIPTIONS) =>
  Schema.String.check(
    Schema.makeFilter(text => text.trim().length > 0 || `\`${field}\` is required and must not be blank.`),
  )
    .annotate({ description: HANDOFF_FIELD_DESCRIPTIONS[field] })
    .pipe(Schema.annotateKey({ messageMissingKey: `\`${field}\` is required and must not be blank.` }));

const optionalText = (field: keyof typeof HANDOFF_FIELD_DESCRIPTIONS) =>
  Schema.optionalKey(Schema.String.annotate({ description: HANDOFF_FIELD_DESCRIPTIONS[field] }));

/** The handoff document's fields, all Markdown text. `goal`, `currentState` and `nextSteps` are required. */
const SubmitHandoffFields = {
  artifacts: optionalText('artifacts'),
  currentState: requiredText('currentState'),
  decisions: optionalText('decisions'),
  goal: requiredText('goal'),
  nextSteps: requiredText('nextSteps'),
  notes: optionalText('notes'),
  openQuestions: optionalText('openQuestions'),
};

/** The handoff document fields, in the order the target's prompt renders them. */
export const HANDOFF_FIELD_NAMES = [
  'goal',
  'currentState',
  'decisions',
  'openQuestions',
  'nextSteps',
  'artifacts',
  'notes',
] as const satisfies readonly (keyof typeof SubmitHandoffFields)[];

/** Compile-time only: errors when a schema field is missing from `HANDOFF_FIELD_NAMES`. */
export type HandoffFieldNamesComplete = [
  Exclude<keyof typeof SubmitHandoffFields, (typeof HANDOFF_FIELD_NAMES)[number]>,
] extends [never]
  ? true
  : { missingFieldName: Exclude<keyof typeof SubmitHandoffFields, (typeof HANDOFF_FIELD_NAMES)[number]> };
export const HANDOFF_FIELD_NAMES_COMPLETE: HandoffFieldNamesComplete = true;

export const SubmitHandoffArgs = Schema.Struct(SubmitHandoffFields).check(
  Schema.makeFilter(args => {
    const total = HANDOFF_FIELD_NAMES.reduce((sum, name) => sum + (args[name]?.length ?? 0), 0);
    return (
      total <= MAX_HANDOFF_DOCUMENT_CHARS ||
      `The handoff is ${total} characters across all fields; the limit is ${MAX_HANDOFF_DOCUMENT_CHARS}. Shorten it, and reference large content by path or URL instead.`
    );
  }),
);

/**
 * What the MCP layer advertises and validates for `submit_handoff`: every field optional and untyped (`Schema.Any`, which keeps the description in the advertised schema), so a missing, blank
 * or wrong-typed one reaches the tool (which answers with a tool error the agent can fix in the same turn) instead of a
 * JSON-RPC invalid-params error. The descriptions still advertise each field's meaning; `SubmitHandoffArgs` does the checking.
 */
const anyText = (field: keyof typeof HANDOFF_FIELD_DESCRIPTIONS) =>
  Schema.optionalKey(Schema.Any.annotate({ description: HANDOFF_FIELD_DESCRIPTIONS[field] }));

export const SubmitHandoffParams = Schema.Struct({
  artifacts: anyText('artifacts'),
  currentState: anyText('currentState'),
  decisions: anyText('decisions'),
  goal: anyText('goal'),
  nextSteps: anyText('nextSteps'),
  notes: anyText('notes'),
  openQuestions: anyText('openQuestions'),
});

/** `list_subagent_targets` takes no arguments (the hub declares it with `Tool.EmptyParams`, which an agent calls with `{}`). */
export const ListSubagentTargetsArgs = Schema.Struct({});

/** The longest a foreground `spawn_subagent` holds a call open: under Codex's 300 s MCP tool timeout. `wait_subagent` has no such limit. */
export const MAX_SUBAGENT_WAIT_MS = 240_000;

export const SpawnSubagentArgs = Schema.Struct({
  additionalDirectories: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description:
      'Absolute extra directories for the subagent, beyond its working directory. Omit to inherit yours; an empty list gives it none. Agents that do not support extra directories ignore them.',
  }),
  configOptions: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Boolean])),
  ).annotate({
    description:
      'Config option values for the subagent, keyed by option id (e.g. { "model": "gpt-5", "effort": "high" }), as listed by list_subagent_targets. Omit for the target defaults.',
  }),
  cwd: Schema.optionalKey(Schema.String).annotate({
    description: 'Absolute working directory for the subagent. Omit to use your own.',
  }),
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
    description: 'A short (3-5 word) name for the subagent, shown to the user.',
  }),
  /** A string: the launch target type lives in `@lib/ui`, the handler validates it. */
  launchTarget: Schema.String.annotate({
    description: 'The launch target to run the subagent on, as listed by list_subagent_targets.',
  }),
  runInBackground: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      'When true, return at once with the subagent id; its result arrives later as a <subagent-report> message. Default false: wait for the result.',
  }),
  task: Schema.String.check(
    Schema.makeFilter(task => task.trim().length > 0 || 'The task must not be empty.'),
    Schema.isMaxLength(MAX_SUBAGENT_TEXT_CHARS),
  ).annotate({
    description: `The complete task for the subagent, as self-contained Markdown (at most ${MAX_SUBAGENT_TEXT_CHARS} characters). It starts with no context but the working directory.`,
  }),
});

export const CancelSubagentArgs = Schema.Struct({
  subagentId: Schema.String.annotate({ description: 'The id of a subagent you started with spawn_subagent.' }),
});

export const WaitSubagentArgs = Schema.Struct({
  ids: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(16)).annotate({
    description: 'The subagent ids (as returned by spawn_subagent) to wait for.',
  }),
  timeoutMs: Schema.optionalKey(Schema.Number).annotate({
    description:
      'How long to wait, in milliseconds. Omit to wait, with no time limit, until every named subagent has finished.',
  }),
});

// Results. Every tool has a success schema and a failure schema. A failure carries a closed `reason` and a `message`
// for the agent (plus structured details only where the agent can act on them); `invalid_arguments` is not one of
// them: the hub rejects bad arguments as MCP InvalidParams before a call is routed.

const ConfigValues = Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Boolean]));

/** The status of a Spawned subagent as an agent reads it. */
export const SubagentStatus = Schema.Literals(['running', 'completed', 'cancelled', 'failed']);
export type SubagentStatus = typeof SubagentStatus.Type;

/** A Spawned subagent session as `spawn_subagent` and `wait_subagent` report it (glossary: Subagent result). */
export const SubagentRecord = Schema.Struct({
  /** The final message, or the failure cause; empty while running. */
  body: Schema.String,
  /** The child's applied Config option values (not display labels). */
  config: ConfigValues,
  description: Schema.String,
  id: Schema.String,
  launchTarget: Schema.String,
  status: SubagentStatus,
  task: Schema.String,
});
export type SubagentRecord = typeof SubagentRecord.Type;

const SubagentTargetOption = Schema.Struct({
  /** Absent when the option has no current value. */
  default: Schema.optionalKey(Schema.Union([Schema.String, Schema.Boolean])),
  id: Schema.String,
  name: Schema.String,
  values: Schema.Array(Schema.Union([Schema.String, Schema.Boolean])),
});

const SubagentTargetModel = Schema.Struct({
  default: Schema.Boolean,
  id: Schema.String,
  name: Schema.String,
  options: Schema.Array(SubagentTargetOption),
});

export const SubagentTarget = Schema.Struct({
  canSpawn: Schema.Boolean,
  label: Schema.String,
  launchTarget: Schema.String,
  models: Schema.Array(SubagentTargetModel),
});
export type SubagentTarget = typeof SubagentTarget.Type;

/** A failure with a closed `reason` set and a `message`; every set includes `not_connected` (no Harness client answered). */
const failureOf = <const Reasons extends readonly string[]>(reasons: Reasons) =>
  Schema.Struct({ message: Schema.String, reason: Schema.Literals([...reasons, 'not_connected'] as const) });

export const SubmitHandoffSuccess = Schema.Struct({ message: Schema.String });
export const SubmitHandoffFailure = failureOf(['not_requested', 'already_submitted', 'invalid_arguments']);

export const ListSubagentTargetsSuccess = Schema.Struct({ targets: Schema.Array(SubagentTarget) });
export const ListSubagentTargetsFailure = failureOf([]);

export const SpawnSubagentSuccess = Schema.Struct({
  /** The running / background hint, when there is one. */
  message: Schema.optionalKey(Schema.String),
  subagent: SubagentRecord,
});
export const SpawnSubagentFailure = Schema.Union([
  failureOf(['unknown_launch_target', 'invalid_config', 'invalid_path', 'start_failed', 'caller_turn_ended']),
  /** A foreground child that failed or was cancelled: still a failure, with the child's record. */
  Schema.Struct({
    message: Schema.String,
    reason: Schema.Literals(['child_failed', 'child_cancelled']),
    subagent: SubagentRecord,
  }),
]);

export const CancelSubagentSuccess = Schema.Struct({
  message: Schema.String,
  status: Schema.Literals(['cancel_requested', 'already_finished']),
});
const unknownSubagentFailure = Schema.Union([
  failureOf([]),
  Schema.Struct({
    message: Schema.String,
    reason: Schema.Literal('unknown_subagent'),
    unknownIds: Schema.Array(Schema.String),
  }),
]);
export const CancelSubagentFailure = unknownSubagentFailure;

/** In the order of the requested ids. */
export const WaitSubagentSuccess = Schema.Struct({ subagents: Schema.Array(SubagentRecord) });
export const WaitSubagentFailure = unknownSubagentFailure;

/** Each tool's success and failure schemas, keyed by tool name. */
export const HUB_TOOL_RESULTS = {
  cancel_subagent: { failure: CancelSubagentFailure, success: CancelSubagentSuccess },
  list_subagent_targets: { failure: ListSubagentTargetsFailure, success: ListSubagentTargetsSuccess },
  spawn_subagent: { failure: SpawnSubagentFailure, success: SpawnSubagentSuccess },
  submit_handoff: { failure: SubmitHandoffFailure, success: SubmitHandoffSuccess },
  wait_subagent: { failure: WaitSubagentFailure, success: WaitSubagentSuccess },
} as const;

export const HUB_TOOL_NAMES = [
  'submit_handoff',
  'list_subagent_targets',
  'spawn_subagent',
  'cancel_subagent',
  'wait_subagent',
] as const;
export type HubToolName = (typeof HUB_TOOL_NAMES)[number];

/** The label for a value outside a closed set (an unlisted tool, a missing or malformed service version). */
export const UNKNOWN_LABEL = 'unknown';

/** A tool name from the allowlist, else `unknown`: the name arrives from the agent and must never be free text. */
export const toolLabel = (name: string): string =>
  HUB_TOOL_NAMES.some(known => known === name) ? name : UNKNOWN_LABEL;

// ---------------------------------------------------------------------------------------------------------------------
// `/clients` messages
// ---------------------------------------------------------------------------------------------------------------------

export const TraceContext = Schema.Struct({
  sampled: Schema.Boolean,
  spanId: Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/)),
  traceId: Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/)),
});
export type TraceContext = typeof TraceContext.Type;

const CommandId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024));

export const CommandEnvelope = Schema.Struct({
  commandId: CommandId,
  type: Schema.Literal('command'),
});

const commandFields = { ...CommandEnvelope.fields, trace: Schema.optionalKey(TraceContext) };
const interactionFields = { ...SessionKey.fields, interactionId: CommandId };

const draftFields = { ...SessionKey.fields, version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) };

const DraftAttachment = Schema.Struct({
  id: CommandId,
  mimeType: Schema.String,
  name: Schema.String,
  uri: Schema.optionalKey(Schema.String),
});
export const InlineImage = Schema.Struct({
  data: Schema.String.check(Schema.isMaxLength(7 * 1024 * 1024)),
  id: CommandId,
  mimeType: Schema.String,
  name: Schema.String,
});
export type InlineImage = typeof InlineImage.Type;

const createSessionFields = {
  additionalDirectories: Schema.optionalKey(Schema.Array(Schema.String)),
  cwd: Schema.String,
  launchTarget: SessionKey.fields.launchTarget,
  systemPrompt: Schema.optionalKey(SessionSystemPromptSchema),
  workspaceFile: Schema.optionalKey(Schema.String),
};
export const BindCommand = Schema.Struct({
  ...commandFields,
  input: Schema.Struct(createSessionFields),
  op: Schema.Literal('bindSession'),
});

export const FirstSendCommand = Schema.Struct({
  ...commandFields,
  input: Schema.Struct({
    ...createSessionFields,
    attachments: Schema.optionalKey(Schema.Array(DraftAttachment).check(Schema.isMaxLength(10))),
    boundSessionId: Schema.optionalKey(SessionKey.fields.sessionId),
    inlineImages: Schema.optionalKey(Schema.Array(InlineImage).check(Schema.isMaxLength(10))),
    config: Schema.optionalKey(ConfigValues),
    projectId: Schema.optionalKey(Schema.String),
    text: Schema.String,
  }),
  op: Schema.Literal('firstSend'),
});
export type FirstSendCommand = typeof FirstSendCommand.Type;

const FirstSendReceiptCommand = Schema.Struct({
  ...commandFields,
  input: Schema.Struct({ attemptedCommandId: CommandId }),
  op: Schema.Literal('getFirstSendReceipt'),
});

export const ImportListCommand = Schema.Struct({
  ...commandFields,
  input: Schema.Struct({
    cursor: Schema.optionalKey(Schema.String),
    cwd: Schema.String,
    launchTarget: SessionKey.fields.launchTarget,
  }),
  op: Schema.Literal('listImportSessions'),
});

export const ProviderCommand = Schema.Struct({
  ...commandFields,
  input: Schema.Struct({ launchTarget: SessionKey.fields.launchTarget }),
  op: Schema.Literals([
    'enableProvider',
    'disableProvider',
    'startProvider',
    'stopProvider',
    'restartProvider',
    'recheckProvider',
    'rescanModels',
    'downloadProvider',
    'installProvider',
    'removeProvider',
  ]),
});
export type ProviderCommand = typeof ProviderCommand.Type;

const ProviderUpdateCommand = Schema.Struct({
  ...commandFields,
  input: Schema.Struct({ launchTarget: SessionKey.fields.launchTarget }),
  op: Schema.Literal('checkProviderUpdate'),
});

const handoffDestinationFields = {
  ...SessionKey.fields,
  additionalDirectories: Schema.optionalKey(Schema.Array(Schema.String)),
  background: Schema.optionalKey(Schema.Boolean),
  config: Schema.optionalKey(ConfigValues),
  cwd: Schema.optionalKey(Schema.String),
  projectId: Schema.optionalKey(Schema.String),
  seedText: Schema.optionalKey(Schema.String),
  target: SessionKey.fields.launchTarget,
  workspaceFile: Schema.optionalKey(Schema.String),
};

export const SessionCommand = Schema.Union([
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({
      ...draftFields,
      attachments: Schema.optionalKey(Schema.Array(DraftAttachment).check(Schema.isMaxLength(20))),
      text: Schema.String,
      requireExactVersion: Schema.optionalKey(Schema.Boolean),
    }),
    op: Schema.Literal('replaceDraft'),
  }),
  Schema.Struct({ ...commandFields, input: Schema.Struct(draftFields), op: Schema.Literal('send') }),
  Schema.Struct({ ...commandFields, input: Schema.Struct(draftFields), op: Schema.Literal('steer') }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({
      ...SessionKey.fields,
      itemId: Schema.String,
      cursorId: Schema.optionalKey(Schema.String),
    }),
    op: Schema.Literal('rewind'),
  }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Union([
      Schema.Struct({
        ...handoffDestinationFields,
        mode: Schema.Literals(['continue', 'fresh_start', 'second_opinion']),
      }),
      Schema.Struct({
        ...handoffDestinationFields,
        mode: Schema.Literal('implement_plan'),
        planFile: Schema.String,
      }),
    ]),
    op: Schema.Literal('startHandoff'),
  }),
  Schema.Struct({ ...commandFields, input: SessionKey, op: Schema.Literals(['retryHandoff', 'dismissHandoff']) }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({ ...SessionKey.fields, image: InlineImage }),
    op: Schema.Literal('uploadImage'),
  }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({ ...SessionKey.fields, id: CommandId }),
    op: Schema.Literal('getImage'),
  }),
  Schema.Struct({ ...commandFields, input: SessionKey, op: Schema.Literal('snooze') }),
  Schema.Struct({ ...commandFields, input: SessionKey, op: Schema.Literal('releaseBound') }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({ ...SessionKey.fields, workspaceFile: Schema.optionalKey(Schema.String) }),
    op: Schema.Literal('setBoundWorkspaceFile'),
  }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({
      ...SessionKey.fields,
      additionalDirectories: Schema.optionalKey(Schema.Array(Schema.String)),
      cwd: Schema.String,
      itemId: Schema.optionalKey(Schema.String),
    }),
    op: Schema.Literal('forkSession'),
  }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({
      ...SessionKey.fields,
      additionalDirectories: Schema.optionalKey(Schema.Array(Schema.String)),
      cwd: Schema.String,
      listed: Schema.optionalKey(
        Schema.Struct({
          _meta: SessionInfo.fields._meta,
          title: SessionInfo.fields.title,
          updatedAt: SessionInfo.fields.updatedAt,
        }),
      ),
      projectId: Schema.optionalKey(Schema.String),
      workspaceProjectCwd: Schema.optionalKey(Schema.String),
      workspaceFile: Schema.optionalKey(Schema.String),
    }),
    op: Schema.Literal('importSession'),
  }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({ ...SessionKey.fields, keepSelection: Schema.optionalKey(Schema.Boolean) }),
    op: Schema.Literal('activate'),
  }),
  Schema.Struct({ ...commandFields, input: SessionKey, op: Schema.Literals(['archiveSession', 'unarchiveSession']) }),
  Schema.Struct({ ...commandFields, input: SessionKey, op: Schema.Literal('deleteSession') }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({ ...SessionKey.fields, title: Schema.String }),
    op: Schema.Literal('renameSession'),
  }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({
      ...SessionKey.fields,
      change: Schema.Union([
        Schema.Struct({ configId: Schema.String, type: Schema.Literal('boolean'), value: Schema.Boolean }),
        Schema.Struct({ configId: Schema.String, type: Schema.Literal('select'), value: Schema.String }),
      ]),
    }),
    op: Schema.Literal('setConfig'),
  }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({ ...SessionKey.fields, directories: Schema.Array(Schema.String) }),
    op: Schema.Literal('applyDirectories'),
  }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({ ...SessionKey.fields, cwd: Schema.String, allowInterruptions: Schema.Boolean }),
    op: Schema.Literal('reopenRelocated'),
  }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({ ...SessionKey.fields, text: Schema.String }),
    op: Schema.Literal('retryPrompt'),
  }),
  Schema.Struct({ ...commandFields, input: SessionKey, op: Schema.Literal('cancel') }),
  Schema.Struct({ ...commandFields, input: SessionKey, op: Schema.Literal('editQueued') }),
  Schema.Struct({ ...commandFields, input: Schema.Struct(draftFields), op: Schema.Literal('queue') }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({ ...interactionFields, optionId: Schema.String }),
    op: Schema.Literal('answerPermission'),
  }),
  Schema.Struct({
    ...commandFields,
    input: Schema.Struct({ ...interactionFields, response: CreateElicitationResponseBody }),
    op: Schema.Literal('answerElicitation'),
  }),
]);
export type SessionCommand = typeof SessionCommand.Type;

/** One partial command per socket. At most 32 Mi characters before JSON decoding. */
export const CommandChunk = Schema.Struct({
  commandId: CommandId,
  count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 })),
  data: Schema.String.check(Schema.isMaxLength(1024 * 1024)),
  index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 31 })),
  type: Schema.Literal('commandChunk'),
});
export type CommandChunk = typeof CommandChunk.Type;

const RpcLogCommand = Schema.Struct({
  ...commandFields,
  input: Schema.Struct({
    launchTarget: SessionKey.fields.launchTarget,
    offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    fromId: Schema.optionalKey(Schema.String),
  }),
  op: Schema.Literal('getRpcLog'),
});

const RpcLogPage = Schema.Struct({
  entries: Schema.Array(
    Schema.Struct({
      direction: Schema.Literals(['in', 'out']),
      id: Schema.String,
      message: Schema.Unknown,
      receivedAt: Schema.Number,
    }),
  ),
  offset: Schema.Int,
  hasMore: Schema.Boolean,
});
export const CommandResult = Schema.Struct({
  reopenUnsupported: Schema.optionalKey(Schema.Literal(true)),
  cancelled: Schema.optionalKey(Schema.Boolean),
  commandId: CommandId,
  draftVersion: Schema.optionalKey(Schema.Int),
  directoryCount: Schema.optionalKey(Schema.Int),
  directoryRefusal: Schema.optionalKey(DirectoryEditRefusal),
  rpcLog: Schema.optionalKey(RpcLogPage),
  image: Schema.optionalKey(InlineImage),
  importPage: Schema.optionalKey(ListSessionsResponse),
  distribution: Schema.optionalKey(ProviderDistributionSchema),
  session: Schema.optionalKey(SessionKey),
  status: Schema.Literals([
    'ok',
    'invalid',
    'unavailable',
    'stale-socket',
    'not-attached',
    'refused',
    'retry',
    'failed',
    'image-failed',
    'accepted',
    'already-accepted',
    'already-resolved',
  ]),
  type: Schema.Literal('commandResult'),
});
export type CommandResult = typeof CommandResult.Type;

export const SelectionChangedFrame = Schema.Struct({
  selected: Schema.NullOr(SessionKey),
  type: Schema.Literal('selectionChanged'),
});
export type SelectionChangedFrame = typeof SelectionChangedFrame.Type;

export const AttentionFrame = Schema.Struct({
  event: Schema.Union([
    Schema.Struct({ ...SessionKey.fields, kind: Schema.Literal('turn-ended'), stopReason: StopReason }),
    Schema.Struct({ ...SessionKey.fields, kind: Schema.Literal('permission') }),
    Schema.Struct({ ...SessionKey.fields, kind: Schema.Literal('elicitation') }),
    Schema.Struct({ ...SessionKey.fields, kind: Schema.Literal('handoff-failed') }),
    Schema.Struct({
      kind: Schema.Literal('handoff-completed'),
      launchTarget: SessionKey.fields.launchTarget,
      mode: Schema.Literals(HANDOFF_MODES),
      sequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      source: Schema.optionalKey(Schema.Struct({ ...SessionKey.fields, projectId: Schema.optionalKey(Schema.String) })),
    }),
  ]),
  type: Schema.Literal('attention'),
});
export type AttentionFrame = typeof AttentionFrame.Type;

/** Legacy forwarding frames for compatibility fixtures. They are outside the protocol 9 message union. */
export const LegacyClientMessage = Schema.Union([
  Schema.Struct({ token: Schema.String, type: Schema.Literal('register') }),
  Schema.Struct({
    launchTarget: Schema.String,
    /** The parent's ACP `sessionId` when this session is a Spawned subagent session; lets hub spans link child to parent. */
    parentSessionId: Schema.optionalKey(Schema.String),
    sessionId: Schema.String,
    token: Schema.String,
    type: Schema.Literal('bind'),
  }),
  Schema.Struct({ token: Schema.String, type: Schema.Literal('revoke') }),
  Schema.Struct({
    isError: Schema.Boolean,
    requestId: Schema.String,
    /** The structured result; the hub validates it against the tool's success (or, with `isError`, failure) schema. */
    result: Schema.Unknown,
    type: Schema.Literal('toolResult'),
  }),
]);
export type LegacyClientMessage = typeof LegacyClientMessage.Type;

/** Client → Hub over protocol 9. */
export const ClientMessage = Schema.Union([
  StoreRequestFrame,
  PatchSettingsFrame,
  SubscribeFrame,
  UnsubscribeFrame,
  FeedAckFrame,
  SelectionFrame,
  SessionCommand,
  ProviderCommand,
  ProviderUpdateCommand,
  RpcLogCommand,
  FirstSendCommand,
  FirstSendReceiptCommand,
  BindCommand,
  ImportListCommand,
  CommandChunk,
]);
export type ClientMessage = typeof ClientMessage.Type;

/** Hub → client: a tool call routed to the client that owns `token`. */
export const ToolCallMessage = Schema.Struct({
  args: Schema.Unknown,
  requestId: Schema.String,
  token: Schema.String,
  /**
   * The hub's `hub.toolCall` span for this call, so the Harness can handle the call as a child of it (one trace). Ids
   * and the sampling flag only, validated to hex because it lands on Harness telemetry (root ADR 0002). Optional added to
   * v3 without a bump (unreleased protocol, like `parentSessionId`).
   */
  trace: Schema.optionalKey(TraceContext),
  tool: Schema.String,
  type: Schema.Literal('toolCall'),
});
export type ToolCallMessage = typeof ToolCallMessage.Type;

/**
 * Hub → client answer to `register`. `accepted: false` means another client already owns the token. A session RPC
 * must not start before an accepted answer, or the agent's first MCP request can 401.
 */
export const RegisteredMessage = Schema.Struct({
  accepted: Schema.Boolean,
  token: Schema.String,
  type: Schema.Literal('registered'),
});

export const LegacyHubMessage = Schema.Union([ToolCallMessage, RegisteredMessage]);
export type LegacyHubMessage = typeof LegacyHubMessage.Type;

export const HubMessage = Schema.Union([
  StoreResponseFrame,
  StoreChangedFrame,
  SettingsChangedFrame,
  SettingsChunkFrame,
  PatchSettingsResult,
  FeedChunkFrame,
  WindowRestoredFrame,
  CommandResult,
  AttentionFrame,
  SelectionChangedFrame,
]);
export type HubMessage = typeof HubMessage.Type;

/** `/clients` handshake query. The secret travels in the query because browser WebSockets cannot set headers. */
export const clientsQuery = (options: {
  readonly appSessionId: string;
  readonly clientKind: ClientKind;
  readonly secret: string;
  readonly settings?: boolean;
  /** Survives a reload, unlike `appSessionId`; identifies the window's attachments. */
  readonly windowId: string;
}): string =>
  new URLSearchParams({
    appSessionId: options.appSessionId,
    clientKind: options.clientKind,
    protocolVersion: String(PROTOCOL_VERSION),
    secret: options.secret,
    ...(options.settings === true ? { settings: '1' } : {}),
    windowId: options.windowId,
  }).toString();
