import { RewindRefusalReason } from '@lib/effect-acp';
import { Effect, Schema } from 'effect';

/**
 * Scenario format: plain data (usually a `.ts` module) decoded at load time, so a malformed step fails at
 * startup instead of throwing mid-turn inside the SDK. Required fields mirror what the SDK requires on the wire.
 */

const Text = Schema.String;

const MessageStep = Schema.Struct({
  kind: Schema.Literal('message'),
  messageId: Schema.optionalKey(Schema.String),
  text: Text,
});

const ThoughtStep = Schema.Struct({
  kind: Schema.Literal('thought'),
  messageId: Schema.optionalKey(Schema.String),
  text: Text,
});

/** `update: true` emits a `tool_call_update` for an existing `toolCallId` instead of a new `tool_call`. */
const ToolCallStep = Schema.Struct({
  kind: Schema.Literal('toolCall'),
  status: Schema.Literals(['pending', 'in_progress', 'completed', 'failed']),
  title: Schema.String,
  toolCallId: Schema.String,
  toolKind: Schema.optionalKey(
    Schema.Literals(['read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'switch_mode', 'other']),
  ),
  update: Schema.optionalKey(Schema.Boolean),
});

const PlanStep = Schema.Struct({
  entries: Schema.Array(
    Schema.Struct({
      content: Schema.String,
      priority: Schema.Literals(['high', 'medium', 'low']),
      status: Schema.Literals(['pending', 'in_progress', 'completed']),
    }),
  ),
  kind: Schema.Literal('plan'),
});

/** Sends `session/request_permission`; a `cancelled` outcome ends the turn with `cancelled`. */
const PermissionStep = Schema.Struct({
  kind: Schema.Literal('permission'),
  options: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(['allow_once', 'allow_always', 'reject_once', 'reject_always']),
      name: Schema.String,
      optionId: Schema.String,
    }),
  ),
  title: Schema.String,
  toolCallId: Schema.String,
});

/** Sends a form-mode `elicitation/create`; a `cancel` action ends the turn with `cancelled`. */
const ElicitStep = Schema.Struct({
  kind: Schema.Literal('elicit'),
  message: Schema.String,
  properties: Schema.Record(Schema.String, Schema.Unknown),
  required: Schema.optionalKey(Schema.Array(Schema.String)),
});

const DelayStep = Schema.Struct({
  kind: Schema.Literal('delay'),
  ms: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
});

/** Blocks until the named gate is released (client notification `_mock/release_gate`) or the turn is cancelled. */
const GateStep = Schema.Struct({
  kind: Schema.Literal('gate'),
  name: Schema.String,
});

const StopStep = Schema.Struct({
  kind: Schema.Literal('stop'),
  reason: Schema.Literals(['end_turn', 'max_tokens', 'max_turn_requests', 'refusal', 'cancelled']),
});

export const Step = Schema.Union([
  MessageStep,
  ThoughtStep,
  ToolCallStep,
  PlanStep,
  PermissionStep,
  Schema.Struct({
    args: Schema.Record(Schema.String, Schema.Unknown),
    kind: Schema.Literal('hubTool'),
    name: Schema.String,
    reportToolCall: Schema.optionalKey(Schema.Boolean),
    whenTextIncludes: Schema.optionalKey(Schema.String),
  }),
  ElicitStep,
  DelayStep,
  GateStep,
  StopStep,
]);
export type Step = typeof Step.Type;

/** One `session/prompt` worth of steps; ends `end_turn` unless a `stop` step or cancellation ends it first. */
export const Turn = Schema.Struct({ steps: Schema.Array(Step) });
export type Turn = typeof Turn.Type;

const HistoryItem = Schema.Struct({
  messageId: Schema.String,
  role: Schema.Literals(['user', 'agent']),
  text: Text,
});

const ConfigOption = Schema.Struct({
  _meta: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  category: Schema.optionalKey(Schema.String),
  currentValue: Schema.String,
  id: Schema.String,
  name: Schema.String,
  options: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
  type: Schema.Literal('select'),
});
export type ConfigOption = typeof ConfigOption.Type;

/** A `model` select, so a Client reaches a usable session without scenario boilerplate. */
const defaultConfigOptions: readonly ConfigOption[] = [
  {
    category: 'model',
    currentValue: 'mock-model',
    id: 'model',
    name: 'Model',
    options: [{ name: 'Mock model', value: 'mock-model' }],
    type: 'select',
  },
];

export const Scenario = Schema.Struct({
  /** When set, rewind requests are refused with this reason. */
  rewind: Schema.optionalKey(
    Schema.Struct({
      refuse: Schema.optionalKey(RewindRefusalReason),
    }),
  ),
  /** Merged over `{ loadSession }` in the `initialize` response. */
  /** `session/close` is accepted and never answered. */
  hangClose: Schema.optionalKey(Schema.Boolean),
  refusedConfigOption: Schema.optionalKey(Schema.String),
  steering: Schema.optionalKey(Schema.Boolean),
  agentCapabilities: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  configOptions: Schema.Array(ConfigOption).pipe(Schema.withDecodingDefaultKey(Effect.succeed(defaultConfigOptions))),
  description: Schema.optionalKey(Schema.String),
  /** Simulates a stuck agent: `session/cancel` is accepted and ignored. */
  ignoreCancel: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  name: Schema.String,
  /** Ids handed out by successive `session/new` calls (`session/new` errors once exhausted). */
  sessionIds: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(['mock-session-1']))),
  /** Pre-existing sessions replayed by `session/load`. */
  sessions: Schema.Record(
    Schema.String,
    Schema.Struct({
      history: Schema.Array(HistoryItem),
      replayInfo: Schema.optionalKey(Schema.Struct({ title: Schema.String, updatedAt: Schema.String })),
    }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  /** The nth `session/prompt` on a session runs the nth turn. */
  turns: Schema.Array(Turn),
});
export type Scenario = typeof Scenario.Type;

export const decodeScenario = (input: unknown): Scenario => Schema.decodeUnknownSync(Scenario)(input);

/** A named scenario; `make` receives `--param` values so generated scenarios can be tuned from the CLI. */
export type ScenarioDefinition = {
  readonly description: string;
  readonly make: (params: Readonly<Record<string, string>>) => unknown;
  readonly name: string;
};

/**
 * Pads `sessionIds` to `count` with `mock-session-<n>` ids (never shrinks). A live app creates more sessions than a
 * scenario scripts (it probes the agent's config options on a throwaway session first), so its launcher asks for more.
 */
export const withSessionCount = (sessionIds: readonly string[], count: number | undefined): readonly string[] => [
  ...sessionIds,
  ...Array.from(
    { length: Math.max(0, (count ?? 0) - sessionIds.length) },
    (_, i) => `mock-session-${sessionIds.length + i + 1}`,
  ),
];
