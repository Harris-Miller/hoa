/**
 * What each Hub feed holds: the JSON views the Hub publishes and a window reads. The types are what the Hub builds; the
 * Schemas check, in a window, the fields a reader relies on. They are guards only, never decoders, so fields they do
 * not name pass through untouched.
 */
import { Schema } from 'effect';
import type { Atom } from 'effect/reactivity';

import type {
  AcpBootstrapPhase,
  BackendHarnessSnapshot,
  PendingClientRequestKind,
  SessionSnapshot,
  SessionStatus,
  SharedComposerDraft,
} from './harness/acpSessionBootstrap.ts';
import { ALL_AGENT_LAUNCH_TARGETS } from './harness/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from './harness/agentLaunchTarget.ts';
import type { backendDesiredStateAtom, commandCatalogAtom, configOptionIndexAtom } from './harness/backendAtoms.ts';
import type { PendingElicitation, PendingPermission } from './harness/pendingInteractions.ts';
import type { ProviderRuntimeInfo } from './harness/providerRuntime.ts';
import type { LatestCheck, RuntimeJob } from './harness/providerView.ts';
import type { ChatItem, SessionTranscript } from './harness/sessionUpdateReducer.ts';
import type { SubagentSnapshot } from './harness/subagent.ts';

export type FeedPermission = Omit<PendingPermission, 'resolve'> & { readonly id: string };
export type FeedElicitation = Omit<PendingElicitation, 'resolve'>;

/** Maps travel as entry arrays. */
export type FeedTranscript = Omit<SessionTranscript, 'cursors' | 'messageIndices' | 'toolCallIndices'> & {
  readonly cursors: readonly (readonly [
    string,
    SessionTranscript['cursors'] extends ReadonlyMap<string, infer V> ? V : never,
  ])[];
  readonly messageIndices: readonly (readonly [string, number])[];
  readonly toolCallIndices: readonly (readonly [string, number])[];
};

/** A Session or Subagent session as published. Distributes over the Subagent union. */
export type FeedHolder<H> = H extends unknown
  ? Omit<
      H,
      'pendingElicitation' | 'pendingPermission' | 'transcript' | 'waitingElicitations' | 'waitingPermissions'
    > & {
      readonly pendingElicitation?: FeedElicitation | undefined;
      readonly pendingPermission?: FeedPermission | undefined;
      readonly transcript: FeedTranscript;
      readonly waitingElicitations?: readonly FeedElicitation[] | undefined;
      readonly waitingPermissions?: readonly FeedPermission[] | undefined;
    }
  : never;

export type SessionFeedState = {
  /** Send receipts retained by the Hub even after the active transcript is released. */
  readonly acceptedSends?: readonly {
    readonly commandId: string;
    readonly draftVersion: number;
    readonly attachmentCount?: number;
  }[];
  readonly draft: Omit<SharedComposerDraft, 'accepted'> | null;
  readonly handoffReady?: boolean;
  readonly handoffDocument?: string;
  readonly handoffLocksSend?: boolean;
  readonly session: FeedHolder<SessionSnapshot> | null;
  readonly subagents: Readonly<Record<string, FeedHolder<SubagentSnapshot>>>;
};

export type FeedSessionSummary = {
  readonly cwd?: string;
  readonly relocationBusy?: boolean;
  readonly needsInput: boolean;
  readonly running: boolean;
  readonly status: SessionStatus;
};

export type ProviderRequirements = {
  readonly info?: ProviderRuntimeInfo | undefined;
  readonly job: RuntimeJob;
  readonly latest: LatestCheck;
};

export type SummaryFeedState = {
  readonly providers: Readonly<
    Record<
      AgentLaunchTarget,
      Pick<BackendHarnessSnapshot, 'agentCapabilities' | 'failure' | 'phase' | 'sessionHistory'> & {
        readonly commandCatalog: Atom.Type<ReturnType<typeof commandCatalogAtom>>;
        readonly configOptionIndex: Atom.Type<ReturnType<typeof configOptionIndexAtom>>;
        readonly desired: Atom.Type<ReturnType<typeof backendDesiredStateAtom>>;
        readonly requirements?: ProviderRequirements | undefined;
        readonly sessions: Readonly<Record<string, FeedSessionSummary>>;
      }
    >
  >;
};

/** `satisfies` makes a new member of the union fail to compile here, so the guard cannot fall behind it. */
const literalsOf = <K extends string>(keys: Readonly<Record<K, true>>) => Schema.Literals(Object.keys(keys) as K[]);

const status = literalsOf({ activating: true, active: true, inactive: true } satisfies Record<SessionStatus, true>);
const phase = literalsOf({
  connecting: true,
  error: true,
  initialized: true,
  ready: true,
  usable: true,
} satisfies Record<AcpBootstrapPhase, true>);
const itemKind = literalsOf({
  agent_message: true,
  agent_thought: true,
  elicitation_summary: true,
  inter_session_message: true,
  plan: true,
  request_error: true,
  session_failure: true,
  subagent: true,
  tool_call: true,
  user_message: true,
} satisfies Record<ChatItem['kind'], true>);

const AnyObject = Schema.Record(Schema.String, Schema.Unknown);
const entriesOf = <S extends Schema.Top>(value: S) => Schema.Array(Schema.Tuple([Schema.String, value]));
const interaction = Schema.Struct({ id: Schema.String, request: AnyObject, sessionId: Schema.String });
const holderFields = {
  pendingElicitation: Schema.optional(interaction),
  pendingPermission: Schema.optional(interaction),
  sessionId: Schema.String,
  transcript: Schema.Struct({
    cursors: entriesOf(AnyObject),
    items: Schema.Array(Schema.Struct({ id: Schema.String, kind: itemKind, text: Schema.optional(Schema.String) })),
    messageIndices: entriesOf(Schema.Number),
    toolCallIndices: entriesOf(Schema.Number),
  }),
  waitingElicitations: Schema.optional(Schema.Array(interaction)),
  waitingPermissions: Schema.optional(Schema.Array(interaction)),
};

const draftContentFields = {
  attachments: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      mimeType: Schema.String,
      name: Schema.String,
      uri: Schema.optionalKey(Schema.String),
    }),
  ),
  text: Schema.String,
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
};

const sessionShape = Schema.Struct({
  acceptedSends: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        commandId: Schema.String,
        draftVersion: draftContentFields.version,
        attachmentCount: Schema.optionalKey(draftContentFields.version),
      }),
    ),
  ),
  handoffReady: Schema.optionalKey(Schema.Boolean),
  handoffDocument: Schema.optionalKey(Schema.String),
  handoffLocksSend: Schema.optionalKey(Schema.Boolean),
  draft: Schema.NullOr(
    Schema.Struct({
      ...draftContentFields,
      queued: Schema.optional(Schema.Struct(draftContentFields)),
    }),
  ),
  session: Schema.NullOr(
    Schema.Struct({
      ...holderFields,
      pendingClientRequest: Schema.optional(
        literalsOf({ config: true, prompt: true, rewind: true } satisfies Record<PendingClientRequestKind, true>),
      ),
      status,
    }),
  ),
  subagents: Schema.Record(
    Schema.String,
    Schema.Struct({
      ...holderFields,
      kind: Schema.Literals(['native', 'spawned']),
      parentSessionId: Schema.String,
    }),
  ),
});

const providerShape = Schema.Struct({
  requirements: Schema.optional(
    Schema.Struct({
      info: Schema.optional(
        Schema.Struct({
          cli: Schema.Union([
            Schema.Struct({ _tag: Schema.Literal('Found'), path: Schema.String }),
            Schema.Struct({ _tag: Schema.Literals(['Missing', 'NotRequired']) }),
          ]),
          document: Schema.Union([
            Schema.Struct({ _tag: Schema.Literals(['NotLoaded', 'Unmanaged']) }),
            Schema.Struct({ _tag: Schema.Literal('Unreadable'), message: Schema.String }),
            Schema.Struct({
              _tag: Schema.Literal('Read'),
              snapshot: Schema.Struct({
                active: Schema.optional(Schema.String),
                cleanupFailures: Schema.Array(Schema.Struct({ error: Schema.String, version: Schema.String })),
                downloaded: Schema.Array(Schema.String),
              }),
            }),
          ]),
        }),
      ),
      job: Schema.Union([
        Schema.Struct({ _tag: Schema.Literals(['Downloading', 'Installing']), version: Schema.String }),
        Schema.Struct({ _tag: Schema.Literal('Failed'), detail: Schema.String, message: Schema.String }),
        Schema.Struct({ _tag: Schema.Literals(['Idle', 'Removing']) }),
      ]),
      latest: Schema.Union([
        Schema.Struct({ _tag: Schema.Literal('Available'), version: Schema.String }),
        Schema.Struct({ _tag: Schema.Literal('Failed'), message: Schema.String }),
        Schema.Struct({ _tag: Schema.Literals(['Checking', 'Idle', 'UpToDate']) }),
      ]),
    }),
  ),
  agentCapabilities: Schema.Record(Schema.String, Schema.Boolean),
  desired: Schema.String,
  phase,
  sessionHistory: Schema.Array(Schema.Struct({ cwd: Schema.String, sessionId: Schema.String })),
  sessions: Schema.Record(
    Schema.String,
    Schema.Struct({
      cwd: Schema.optionalKey(Schema.String),
      needsInput: Schema.Boolean,
      relocationBusy: Schema.optionalKey(Schema.Boolean),
      running: Schema.Boolean,
      status,
    }),
  ),
});

const summaryShape = Schema.Struct({
  providers: Schema.Struct(Object.fromEntries(ALL_AGENT_LAUNCH_TARGETS.map(target => [target, providerShape]))),
});

export const isSessionFeedState = Schema.is(sessionShape) as unknown as (value: unknown) => value is SessionFeedState;
export const isSummaryFeedState = Schema.is(summaryShape) as unknown as (value: unknown) => value is SummaryFeedState;
