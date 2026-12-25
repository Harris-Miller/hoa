/**
 * Agent capabilities: what the Harness may use on one Backend connection, read once from the initialize result and
 * already narrowed per Provider. Also the initialize request's client capabilities (the AIR offer), so both halves of
 * the handshake live here.
 *
 * Not the ACP `agentCapabilities` wire field, nor `@lib/effect-acp`'s opaque `AgentCapabilities` schema: this record
 * also reads top-level `_meta` (Steering, AIR) and applies Provider quirks.
 */
import type { InitializeRequest } from '@lib/effect-acp';
import { Effect, Option, Predicate, Schema } from 'effect';

import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { agentLaunchTargetLabel } from './agentLaunchTarget.ts';
import type { AirCapability } from './airMeta.ts';
import { airCapability, airMeta } from './airMeta.ts';

const AGENT_CAPABILITY_KEYS = [
  'promptEmbeddedContext',
  'promptImage',
  'sessionAdditionalDirectories',
  'sessionArchive',
  'sessionClose',
  'sessionDelete',
  'sessionFork',
  'sessionLoad',
  'sessionList',
  'sessionRename',
  'sessionResume',
  'sessionRewind',
  'sessionSystemPrompt',
  'steeringSupported',
] as const;

export type AgentCapability = (typeof AGENT_CAPABILITY_KEYS)[number];

/**
 * - `promptEmbeddedContext` / `promptImage`: `agentCapabilities.promptCapabilities.*`
 * - `sessionLoad`: `agentCapabilities.loadSession`
 * - `sessionArchive` / `sessionRename`: AIR `_meta.jetbrains.air.capabilities`
 * - `sessionAdditionalDirectories` / `sessionClose` / `sessionFork` / `sessionResume`: `agentCapabilities.sessionCapabilities.*` (`sessionDelete`: `session/delete`; resume minus never-resume Providers)
 * - `sessionSystemPrompt`: `agentCapabilities.sessionCapabilities.systemPrompt` present and non-null (append is always implied; `override` is never used)
 * - `steeringSupported`: top-level `_meta.steering.supported === true`
 */
export type AgentCapabilities = Readonly<Record<AgentCapability, boolean>>;

export const NO_AGENT_CAPABILITIES: AgentCapabilities = {
  promptEmbeddedContext: false,
  promptImage: false,
  sessionAdditionalDirectories: false,
  sessionArchive: false,
  sessionClose: false,
  sessionDelete: false,
  sessionFork: false,
  sessionLoad: false,
  sessionList: false,
  sessionRename: false,
  sessionResume: false,
  sessionRewind: false,
  sessionSystemPrompt: false,
  steeringSupported: false,
};

type ProviderQuirks = {
  /**
   * AIR capabilities offered in initialize: `sessionIndex` (Archive / Rename are only answered when offered),
   * `loadReplayEnd` (the agent marks the end of a `session/load` replay).
   */
  readonly airClientCapabilities: readonly AirCapability[];
  /**
   * Fork from here (`session/fork` at a message id) works: the adapter honours `_meta.jetbrains.air.fork`, but
   * advertises no marker for it, so it is flagged per launch target.
   */
  readonly forksAtMessage: boolean;
  /** Offer `session.cursors`: the adapter then announces `cursor_update` rows. */
  readonly announcesCursors: boolean;
  /**
   * The adapter takes Claude Agent SDK options in `_meta.claudeCode.options`, whose `allowedTools` run without a
   * permission prompt: how injected MCP tools are pre-approved.
   */
  readonly claudeCodeOptions: boolean;
  /** Never `session/resume`, whatever is advertised (desktop ADR-0013: Cursor until resume is proven). */
  readonly neverResume: boolean;
};

const PROVIDER_QUIRKS: Readonly<Record<AgentLaunchTarget, ProviderQuirks>> = {
  'antigravity-acp': {
    airClientCapabilities: [],
    announcesCursors: false,
    claudeCodeOptions: false,
    forksAtMessage: false,
    neverResume: false,
  },
  'claude-agent-acp': {
    airClientCapabilities: [
      airCapability.sessionIndex,
      airCapability.sessionFailure,
      airCapability.loadReplayEnd,
      airCapability.recommendedValue,
      airCapability.backgroundSubagents,
      airCapability.sessionRewind,
    ],
    announcesCursors: true,
    claudeCodeOptions: true,
    forksAtMessage: true,
    neverResume: false,
  },
  'codex-acp': {
    airClientCapabilities: [
      airCapability.sessionIndex,
      airCapability.sessionFailure,
      airCapability.recommendedValue,
      airCapability.sessionRewind,
    ],
    announcesCursors: true,
    claudeCodeOptions: false,
    forksAtMessage: false,
    neverResume: false,
  },
  'cursor-acp': {
    airClientCapabilities: [],
    announcesCursors: false,
    claudeCodeOptions: false,
    forksAtMessage: false,
    neverResume: true,
  },
  'mock-acp': {
    airClientCapabilities: [airCapability.sessionRewind],
    announcesCursors: true,
    claudeCodeOptions: false,
    forksAtMessage: false,
    neverResume: false,
  },
};

/** True when the client offers AIR `sessionIndex` to this launch target (its `session/list` honours the AIR list meta). */
export const declaresSessionIndex = (launchTarget: AgentLaunchTarget): boolean =>
  PROVIDER_QUIRKS[launchTarget].airClientCapabilities.includes(airCapability.sessionIndex);

/** True when this launch target's adapter can fork at a message id ("Fork from here"). */
export const forksAtMessage = (launchTarget: AgentLaunchTarget): boolean =>
  PROVIDER_QUIRKS[launchTarget].forksAtMessage;

/** Value at `path`, or undefined when any step is not an object. */
const at = (value: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((node, key) => (Predicate.isObject(node) ? node[key] : undefined), value);

/** ACP capabilities are `true` or a (possibly growing) object; anything else is unsupported. */
const isAdvertised = (value: unknown): boolean => value === true || Predicate.isObject(value);

const decodeStrings = Schema.decodeUnknownOption(Schema.Array(Schema.String));

const airCapabilities = (initializeResult: unknown): readonly string[] =>
  Option.getOrElse(decodeStrings(at(initializeResult, ['_meta', 'jetbrains', 'air', 'capabilities'])), () => []);

/** Read once per initialize. Total: never throws; any non-object input reads as `NO_AGENT_CAPABILITIES`. */
export const agentCapabilitiesFrom = (
  launchTarget: AgentLaunchTarget,
  initializeResult: unknown,
): AgentCapabilities => {
  const prompt = (key: string) => isAdvertised(at(initializeResult, ['agentCapabilities', 'promptCapabilities', key]));
  const session = (key: string) =>
    isAdvertised(at(initializeResult, ['agentCapabilities', 'sessionCapabilities', key]));
  const air = airCapabilities(initializeResult);
  return {
    promptEmbeddedContext: prompt('embeddedContext'),
    promptImage: prompt('image'),
    sessionAdditionalDirectories: session('additionalDirectories'),
    sessionArchive: air.includes(airCapability.sessionArchive),
    sessionClose: session('close'),
    sessionDelete: session('delete'),
    sessionFork: session('fork'),
    sessionLoad: at(initializeResult, ['agentCapabilities', 'loadSession']) === true,
    sessionList: session('list'),
    sessionRename: air.includes(airCapability.sessionRename),
    sessionResume: !PROVIDER_QUIRKS[launchTarget].neverResume && session('resume'),
    sessionRewind: air.includes(airCapability.sessionRewind),
    sessionSystemPrompt: session('systemPrompt'),
    steeringSupported: at(initializeResult, ['_meta', 'steering', 'supported']) === true,
  };
};

/** Whether the Agent advertised `mcpCapabilities.http`, i.e. may be handed an HTTP MCP server (ACP session-setup). */
export const supportsMcpHttp = (initializeResult: unknown): boolean =>
  at(initializeResult, ['agentCapabilities', 'mcpCapabilities', 'http']) === true;

/**
 * Session-setup `_meta` that lets `tools` of the injected MCP server `serverName` run without a permission prompt, or
 * undefined when this launch target's adapter offers no way to (the agent then asks as for any tool).
 */
export const mcpToolPreapprovalMeta = (
  launchTarget: AgentLaunchTarget,
  serverName: string,
  tools: readonly string[],
): Record<string, unknown> | undefined =>
  PROVIDER_QUIRKS[launchTarget].claudeCodeOptions
    ? { claudeCode: { options: { allowedTools: tools.map(tool => `mcp__${serverName}__${tool}`) } } }
    : undefined;

/**
 * `clientCapabilities` for this launch target's initialize request (AIR offer: `sessionIndex` + `sessionFailure` for
 * Claude / Codex, plus `loadReplayEnd` and `backgroundSubagents` for Claude, plus `recommendedValue` for both).
 * `sessionFailure` is client-side only: declaring it makes the adapters send typed failure rows instead of plain-text
 * chunks (e.g. Codex `Warning:` text), so the client filters nothing.
 */
export const clientCapabilitiesFor = (launchTarget: AgentLaunchTarget): InitializeRequest['clientCapabilities'] => ({
  ...(PROVIDER_QUIRKS[launchTarget].airClientCapabilities.length > 0
    ? { _meta: airMeta({ capabilities: PROVIDER_QUIRKS[launchTarget].airClientCapabilities }) }
    : {}),
  elicitation: { form: {}, url: {} },
  // `cursors` makes Claude and Codex announce `cursor_update` rows (what Fork from here and Rewind target).
  session: {
    configOptions: { boolean: {} },
    ...(PROVIDER_QUIRKS[launchTarget].announcesCursors ? { cursors: {} } : {}),
  },
  subagents: {},
});

export class AgentCapabilityMissing extends Schema.TaggedError<AgentCapabilityMissing>()('AgentCapabilityMissing', {
  capability: Schema.Literals(AGENT_CAPABILITY_KEYS),
  launchTarget: Schema.String,
  message: Schema.String,
}) {}

/** Fails with `AgentCapabilityMissing` unless `capabilities[capability]`. No side effects. */
export const requireAgentCapability = (
  capabilities: AgentCapabilities,
  launchTarget: AgentLaunchTarget,
  capability: AgentCapability,
): Effect.Effect<void, AgentCapabilityMissing> =>
  capabilities[capability]
    ? Effect.void
    : Effect.fail(
        new AgentCapabilityMissing({
          capability,
          launchTarget,
          message: `${agentLaunchTargetLabel(launchTarget)} does not support ${capability}`,
        }),
      );
