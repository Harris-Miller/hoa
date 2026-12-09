/** Bootstrap phase model and normalizers for ACP session startup. */

import type { Cause } from 'effect';

import { isRecord } from '../isRecord.ts';
import { NO_AGENT_CAPABILITIES } from './agentCapabilities.ts';
import type { AgentCapabilities } from './agentCapabilities.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { recommendedValueOf, withoutLiveActivityState } from './airMeta.ts';
import type { RpcWireEntry } from './backendHarness.ts';
import type { HarnessFailure } from './harnessFailure.ts';
import { decodeHistoryEntry, withLastPromptTime } from './historyEntry.ts';
import type { HistoryEntryFields } from './historyEntry.ts';
import type { PendingElicitation, PendingPermission } from './pendingInteractions.ts';
import { normalizeSessionDirectories, omitSessionDirectories } from './sessionDirectories.ts';
import type { SessionDirectories } from './sessionDirectories.ts';
import { normalizeSystemPrompt } from './sessionSystemPrompt.ts';
import type { SessionSystemPrompt } from './sessionSystemPrompt.ts';
import type { AvailableCommand, SessionTranscript } from './sessionUpdateReducer.ts';
import { emptySessionTranscript } from './sessionUpdateReducer.ts';
import type { SessionUsage } from './sessionUsage.ts';
import type { SubagentRecord } from './subagent.ts';

export type AcpBootstrapPhase = 'connecting' | 'error' | 'initialized' | 'ready' | 'signing-in' | 'usable';

/** `usable`: initialize (and Sign in) done and a Config option index exists (cached or probe-seeded), so session RPCs work. `ready`: session list published too. */
export const isUsablePhase = (phase: AcpBootstrapPhase): boolean => phase === 'usable' || phase === 'ready';

export type SessionStatus = 'activating' | 'active' | 'inactive';

/** True while load/resume is in flight or the session is loaded on the agent. */
export const isSessionActiveOrActivating = (status: SessionStatus): boolean =>
  status === 'active' || status === 'activating';

export type PendingClientRequestKind = 'config' | 'prompt';

export type SessionSnapshot = SessionDirectories & {
  /** System prompt snapshot applied at creation (private: never logged or sent to analytics). Absent: Provider default. */
  readonly systemPrompt?: SessionSystemPrompt;
  readonly availableCommands?: readonly AvailableCommand[];
  /** Session cwd when known (create, handoff, or activate resolve). Absent until stamped. */
  readonly cwd?: string;
  /** Die defects from a failed `session/load` or `session/resume` Exit cause. Cleared on re-activate. */
  readonly defects?: readonly unknown[];
  /** Outstanding client→agent RPC kind; absent/undefined when none. */
  readonly pendingClientRequest?: PendingClientRequestKind | undefined;
  readonly pendingElicitation?: PendingElicitation;
  readonly pendingPermission?: PendingPermission;
  /** Pending elicitations raised after the shown one, oldest first (absent when none). */
  readonly waitingElicitations?: readonly PendingElicitation[];
  /** Pending permissions raised after the shown one, oldest first (absent when none). */
  readonly waitingPermissions?: readonly PendingPermission[];
  /** Set when the user requested Prompt turn cancel; cleared with pending client request. */
  readonly promptCancelRequested?: boolean;
  /** Session configuration (glossary): the agent's last-reported Config options. Absent until reported. */
  readonly configuration?: SessionConfiguration;
  readonly configRestoreNotices?: readonly string[];
  /**
   * Set while activating (`load` or `resume`) once the agent's AIR `loadReplayEnd` marker arrived: the replayed history
   * is complete. Cleared by `beginActivation`. The transcript already renders while `activating`, so this only decides
   * whether a failed activation keeps the replayed transcript.
   */
  readonly replayComplete?: boolean;
  /**
   * The `session_info_update` title / updated time replayed while activating a session that has no History row yet (Import
   * commits its row only after the load). Cleared by `beginActivation`, dropped by `finishActivation`.
   */
  readonly replayInfo?: { readonly title?: string; readonly updatedAt?: string };
  /**
   * Set while a new Import's activation owns this entry (no History row yet). Connection lost drops such an entry instead
   * of preserving it `inactive`; `finishActivation` clears it on the atomic commit.
   */
  readonly provisional?: true;
  readonly sessionId: string;
  readonly status: SessionStatus;
  readonly transcript: SessionTranscript;
  readonly usage?: SessionUsage;
};

/** Non-empty trimmed cwd, else undefined. */
const nonEmptyCwd = (cwd: string | undefined): string | undefined => {
  if (cwd === undefined) {
    return undefined;
  }
  const trimmed = cwd.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

/**
 * ADR 0005 activate resolve: prefer snapshot cwd, else history cwd.
 * Absent entry / empty / whitespace count as missing.
 */
export const resolveSessionCwd = (
  snapshotCwd: string | undefined,
  historyCwd: string | undefined,
): string | undefined => nonEmptyCwd(snapshotCwd) ?? nonEmptyCwd(historyCwd);

/** Collects `cause.reasons[].defect` values from Die reasons. */
export const defectsFromCause = <E>(cause: Cause.Cause<E>): readonly unknown[] =>
  cause.reasons.flatMap(reason => (reason._tag === 'Die' ? [reason.defect] : []));

/** Collects `cause[].defect` from a wire-encoded Exit Failure cause array. */
export const defectsFromWireCause = (cause: unknown): readonly unknown[] => {
  if (!Array.isArray(cause)) {
    return [];
  }

  return cause.flatMap(reason => (isRecord(reason) && reason._tag === 'Die' ? [reason.defect] : []));
};

/**
 * Prefers the latest inbound Exit Failure's wire `cause[].defect` (keeps JSON-RPC
 * `data`), falling back to Effect Cause Die defects after Schema.Defect decode.
 */
export const defectsFromActivationFailure = <E>(
  rpcWireLog: readonly RpcWireEntry[],
  cause: Cause.Cause<E>,
): readonly unknown[] => {
  for (let index = rpcWireLog.length - 1; index >= 0; index -= 1) {
    const entry = rpcWireLog[index];
    if (
      entry.direction === 'in' &&
      isRecord(entry.message) &&
      entry.message._tag === 'Exit' &&
      isRecord(entry.message.exit) &&
      entry.message.exit._tag === 'Failure'
    ) {
      const wireDefects = defectsFromWireCause(entry.message.exit.cause);
      if (wireDefects.length > 0) {
        return wireDefects;
      }
    }
  }

  return defectsFromCause(cause);
};

/** A Session History row, decoded: the app-owned archived flag and Last prompt time are typed fields (`historyEntry.ts`). */
export type NormalizedSessionInfo = HistoryEntryFields &
  SessionDirectories & {
    readonly [key: string]: unknown;
    readonly cwd: string;
    readonly sessionId: string;
    readonly title?: string;
    readonly updatedAt?: string;
  };

/** Cached `session/list` row; `unavailable` until its provider confirms it with a successful list. */
export type HistoryEntry = NormalizedSessionInfo & { readonly unavailable?: true };

export type UnifiedHistoryEntry = {
  readonly launchTarget: AgentLaunchTarget;
} & NormalizedSessionInfo;

export type BackendHarnessSnapshot = {
  /** What the Harness may use on this Backend connection; read once from the initialize result. */
  readonly agentCapabilities: AgentCapabilities;
  /** Google OAuth URL captured from Antigravity BROWSER helper during Sign in. */
  readonly antigravityAuthUrl?: string;
  readonly failure?: HarnessFailure;
  /** Raw initialize response, Developer panel only; Harness decisions read `agentCapabilities`. */
  readonly initializeResult?: unknown;
  readonly phase: AcpBootstrapPhase;
  readonly sessionHistory: readonly HistoryEntry[];
  readonly sessions: Readonly<Record<string, SessionSnapshot>>;
  /** Subagent child sessions keyed by child id; never top-level sessions (no history, activation, prompts, usage). */
  readonly subagents: SubagentRecord;
};

export type NormalizedModel = {
  readonly description?: string;
  readonly id: string;
  readonly name: string;
};

export type NormalizedModels = {
  readonly currentId?: string;
  readonly options: readonly NormalizedModel[];
};

export type NormalizedCapability = {
  readonly enabled: boolean;
  readonly path: string;
};

export type NormalizedAuthMethod = {
  readonly id: string;
  readonly name?: string;
};

export type NormalizedAgentInfo = {
  readonly name: string;
  readonly title?: string;
  readonly version: string;
};

export type NormalizedInitializeState = {
  readonly agentInfo?: NormalizedAgentInfo;
  readonly authMethods: readonly NormalizedAuthMethod[];
  readonly capabilities: readonly NormalizedCapability[];
  readonly metaExtensions: readonly { readonly key: string; readonly summary: string }[];
  readonly protocolVersion?: number;
};

export type NormalizedConfigChoice = {
  readonly description?: string;
  readonly id: string;
  readonly name: string;
};

type NormalizedConfigOptionBase = {
  readonly category?: string;
  readonly description?: string;
  readonly id: string;
  readonly name: string;
};

export type NormalizedSelectConfigOption = {
  readonly choices: readonly NormalizedConfigChoice[];
  readonly currentValue?: string;
  /** AIR `recommendedValue`: the choice the agent suggests, independent of `currentValue`. */
  readonly recommendedValue?: string;
  readonly type: 'select';
} & NormalizedConfigOptionBase;

export type NormalizedBooleanConfigOption = {
  readonly currentValue?: boolean;
  readonly type: 'boolean';
} & NormalizedConfigOptionBase;

export type NormalizedConfigOption = NormalizedBooleanConfigOption | NormalizedSelectConfigOption;

/** Session configuration (glossary): one Session's Config options as the agent last reported them. */
export type SessionConfiguration = readonly NormalizedConfigOption[];

export const initialBackendHarnessSnapshot = (): BackendHarnessSnapshot => ({
  agentCapabilities: NO_AGENT_CAPABILITIES,
  phase: 'connecting',
  sessionHistory: [],
  sessions: {},
  subagents: {},
});

export const initialSessionSnapshot = (sessionId: string, status: SessionStatus = 'inactive'): SessionSnapshot => ({
  sessionId,
  status,
  transcript: emptySessionTranscript(),
});

/** Temp-cwd prefix for Config probe sessions — never shown as history entries. */
export const CONFIG_PROBE_CWD_PREFIX = 'hoa-config-probe-';

export const isConfigProbeCwd = (cwd: string): boolean => {
  const base = cwd.replaceAll('\\', '/').split('/').pop() ?? '';
  return base.startsWith(CONFIG_PROBE_CWD_PREFIX);
};

export const normalizeSessionInfo = (entry: unknown): NormalizedSessionInfo | undefined => {
  if (!isRecord(entry) || typeof entry.sessionId !== 'string' || typeof entry.cwd !== 'string') {
    return undefined;
  }
  if (isConfigProbeCwd(entry.cwd)) {
    return undefined;
  }

  // Directories and the system prompt snapshot only enter through the Harness's own session creation/tracking, never an Agent-supplied list row.
  const { systemPrompt: _systemPrompt, ...row } = omitSessionDirectories(entry);
  return decodeHistoryEntry({
    ...row,
    cwd: entry.cwd,
    sessionId: entry.sessionId,
    title: typeof entry.title === 'string' ? entry.title : undefined,
    updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : undefined,
  });
};

export const normalizeSessionInfoFromNew = (
  result: unknown,
  cwd: string,
  directories?: SessionDirectories,
  systemPrompt?: SessionSystemPrompt,
): NormalizedSessionInfo | undefined => {
  if (!isRecord(result) || typeof result.sessionId !== 'string') {
    return undefined;
  }

  const { systemPrompt: _agentSystemPrompt, ...row } = omitSessionDirectories(result);
  return decodeHistoryEntry({
    ...row,
    ...normalizeSessionDirectories(directories),
    ...normalizeSystemPrompt(systemPrompt),
    cwd,
    sessionId: result.sessionId,
    title: typeof result.title === 'string' ? result.title : undefined,
    updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : new Date(Date.now()).toISOString(),
  });
};

export const upsertHistoryEntry = (
  history: readonly NormalizedSessionInfo[],
  entry: NormalizedSessionInfo,
): readonly NormalizedSessionInfo[] => [entry, ...history.filter(item => item.sessionId !== entry.sessionId)];

/** Apply `session_info_update.title` onto the matching history row (same field as `session/list`). */
export const applySessionInfoTitle = (
  history: readonly NormalizedSessionInfo[],
  sessionId: string,
  title: string | undefined,
): readonly NormalizedSessionInfo[] =>
  history.map(entry => (entry.sessionId === sessionId ? { ...entry, title } : entry));

/** Optimistically advance the matching history row's `updatedAt` (what a later `session/list` returns); never moves it backwards. Unknown row: unchanged. */
export const touchHistoryUpdatedAt = <T extends NormalizedSessionInfo>(
  history: readonly T[],
  sessionId: string,
  updatedAt: string,
): readonly T[] => {
  const incoming = Date.parse(updatedAt);
  if (Number.isNaN(incoming)) {
    return history;
  }
  return history.map(entry => {
    if (entry.sessionId !== sessionId) {
      return entry;
    }
    const existing = entry.updatedAt === undefined ? Number.NaN : Date.parse(entry.updatedAt);
    return Number.isNaN(existing) || incoming > existing ? { ...entry, updatedAt } : entry;
  });
};

/** Optimistically advance the matching history row's **Last prompt time**, only when it already has one; never backwards. Unknown row: unchanged. */
export const touchHistoryLastPromptTime = <T extends NormalizedSessionInfo>(
  history: readonly T[],
  sessionId: string,
  at: string,
): readonly T[] => history.map(entry => (entry.sessionId === sessionId ? withLastPromptTime(entry, at) : entry));

/** Drop the matching history row's stale running / requires-action **Activity state** (its turn has ended). Unknown row: unchanged. */
export const clearHistoryActivityState = <T extends NormalizedSessionInfo>(
  history: readonly T[],
  sessionId: string,
): readonly T[] => history.map(entry => (entry.sessionId === sessionId ? withoutLiveActivityState(entry) : entry));

export const normalizeSessionHistory = (listResult: unknown): readonly NormalizedSessionInfo[] => {
  if (!isRecord(listResult) || !Array.isArray(listResult.sessions)) {
    return [];
  }

  return listResult.sessions.flatMap(entry => {
    const normalized = normalizeSessionInfo(entry);
    return normalized === undefined ? [] : [normalized];
  });
};

/** The time a row sorts by: its **Last prompt time**, else `updatedAt` (also when the Last prompt time is unparseable). Neither usable reads as negative infinity. */
const sortTimeMs = (entry: NormalizedSessionInfo): number => {
  const prompted = Date.parse(entry.lastPromptTime ?? '');
  const time = Number.isFinite(prompted) ? prompted : Date.parse(entry.updatedAt ?? '');
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
};

/** Newest **Last prompt time** first (falls back to `updatedAt`); a missing time sorts last. Equal times tie-break by `sessionId`. */
export const compareHistoryEntriesByLastPromptDesc = (
  left: NormalizedSessionInfo,
  right: NormalizedSessionInfo,
): number => {
  const leftMs = sortTimeMs(left);
  const rightMs = sortTimeMs(right);
  if (leftMs !== rightMs) {
    return rightMs - leftMs;
  }
  return left.sessionId < right.sessionId ? -1 : left.sessionId > right.sessionId ? 1 : 0;
};

/** Session History order: unarchived rows before archived ones, each newest **Last prompt time** first. */
export const compareHistoryEntries = (left: NormalizedSessionInfo, right: NormalizedSessionInfo): number =>
  Number(left.archived === true) - Number(right.archived === true) ||
  compareHistoryEntriesByLastPromptDesc(left, right);

/** History entries for `cwd` in Session History order (empty when `cwd` is undefined). */
export const sessionsForCwd = <T extends NormalizedSessionInfo>(
  history: readonly T[],
  cwd: string | undefined,
): readonly T[] => (cwd === undefined ? [] : history.filter(entry => entry.cwd === cwd).sort(compareHistoryEntries));

/** VS Code Recent sessions: the newest `limit` unarchived entries for `cwd`, whatever Show archived says. */
export const recentSessionsForCwd = <T extends NormalizedSessionInfo>(
  history: readonly T[],
  cwd: string | undefined,
  limit: number,
): readonly T[] =>
  sessionsForCwd(
    history.filter(entry => entry.archived !== true),
    cwd,
  ).slice(0, limit);

const parseModelOptions = (value: unknown): readonly NormalizedModel[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap(entry => {
    if (!isRecord(entry)) {
      return [];
    }

    const modelId =
      typeof entry.modelId === 'string' ? entry.modelId : typeof entry.value === 'string' ? entry.value : undefined;
    const name = typeof entry.name === 'string' ? entry.name : modelId;
    if (modelId === undefined || name === undefined) {
      return [];
    }

    return [
      {
        description: typeof entry.description === 'string' ? entry.description : undefined,
        id: modelId,
        name,
      },
    ];
  });
};

const findConfigOption = (response: unknown, id: string): Record<string, unknown> | undefined => {
  if (!isRecord(response) || !Array.isArray(response.configOptions)) {
    return undefined;
  }

  return response.configOptions.find(
    (option): option is Record<string, unknown> => isRecord(option) && option.id === id,
  );
};

/** Reads model selection from session config options. */
export const normalizeModels = (sessionNew: unknown): NormalizedModels => {
  if (!isRecord(sessionNew)) {
    return { options: [] };
  }

  const modelOption = findConfigOption(sessionNew, 'model');
  if (modelOption === undefined) {
    return { options: [] };
  }

  return {
    currentId: typeof modelOption.currentValue === 'string' ? modelOption.currentValue : undefined,
    options: parseModelOptions(modelOption.options),
  };
};

const flattenCapabilities = (value: unknown, prefix = ''): readonly NormalizedCapability[] => {
  if (!isRecord(value)) {
    return [];
  }

  return Object.entries(value).flatMap(([key, entry]) => {
    const path = prefix.length > 0 ? `${prefix}.${key}` : key;

    if (typeof entry === 'boolean') {
      return [{ enabled: entry, path }];
    }

    if (isRecord(entry)) {
      if (Object.keys(entry).length === 0) {
        return [{ enabled: true, path }];
      }

      return flattenCapabilities(entry, path);
    }

    return [];
  });
};

const summarizeMetaValue = (value: unknown): string => {
  if (typeof value === 'boolean') {
    return value ? 'yes' : 'no';
  }

  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }

  if (Array.isArray(value)) {
    return value.map(item => (typeof item === 'string' ? item : JSON.stringify(item))).join(', ');
  }

  if (isRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      return 'enabled';
    }

    return entries.map(([key, item]) => `${key}: ${summarizeMetaValue(item)}`).join(' · ');
  }

  return '—';
};

const parseAuthMethods = (value: unknown): readonly NormalizedAuthMethod[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap(entry => {
    if (!isRecord(entry)) {
      return [];
    }

    const id =
      typeof entry.id === 'string' ? entry.id : typeof entry.methodId === 'string' ? entry.methodId : undefined;
    if (id === undefined) {
      return [];
    }

    return [
      {
        id,
        name: typeof entry.name === 'string' ? entry.name : undefined,
      },
    ];
  });
};

const parseConfigChoices = (value: unknown): readonly NormalizedConfigChoice[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap(entry => {
    if (!isRecord(entry)) {
      return [];
    }

    const id = typeof entry.value === 'string' ? entry.value : typeof entry.id === 'string' ? entry.id : undefined;
    const name = typeof entry.name === 'string' ? entry.name : id;
    if (id === undefined || name === undefined) {
      return [];
    }

    return [
      {
        id,
        name,
        ...(typeof entry.description === 'string' ? { description: entry.description } : {}),
      },
    ];
  });
};

export const normalizeInitialize = (initializeResult: unknown): NormalizedInitializeState | undefined => {
  if (!isRecord(initializeResult)) {
    return undefined;
  }

  const agentInfo = isRecord(initializeResult.agentInfo)
    ? (() => {
        const name = typeof initializeResult.agentInfo.name === 'string' ? initializeResult.agentInfo.name : undefined;
        const version =
          typeof initializeResult.agentInfo.version === 'string' ? initializeResult.agentInfo.version : undefined;
        if (name === undefined || version === undefined) {
          return undefined;
        }

        return {
          name,
          title: typeof initializeResult.agentInfo.title === 'string' ? initializeResult.agentInfo.title : undefined,
          version,
        };
      })()
    : undefined;

  const metaExtensions = isRecord(initializeResult._meta)
    ? Object.entries(initializeResult._meta).map(([key, value]) => ({
        key,
        summary: summarizeMetaValue(value),
      }))
    : [];

  return {
    agentInfo,
    authMethods: parseAuthMethods(initializeResult.authMethods),
    capabilities: flattenCapabilities(initializeResult.agentCapabilities),
    metaExtensions,
    protocolVersion:
      typeof initializeResult.protocolVersion === 'number' ? initializeResult.protocolVersion : undefined,
  };
};

export const normalizeConfigOptions = (sessionNew: unknown): readonly NormalizedConfigOption[] => {
  if (!isRecord(sessionNew) || !Array.isArray(sessionNew.configOptions)) {
    return [];
  }

  return sessionNew.configOptions.flatMap((entry): readonly NormalizedConfigOption[] => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string') {
      return [];
    }

    const base = {
      category: typeof entry.category === 'string' ? entry.category : undefined,
      description: typeof entry.description === 'string' ? entry.description : undefined,
      id: entry.id,
      name: entry.name,
    };

    if (entry.type === 'boolean') {
      return [
        {
          ...base,
          currentValue: typeof entry.currentValue === 'boolean' ? entry.currentValue : undefined,
          type: 'boolean',
        },
      ];
    }

    if (entry.type === 'select') {
      const recommendedValue = recommendedValueOf(entry);
      return [
        {
          ...base,
          choices: parseConfigChoices(entry.options),
          currentValue: typeof entry.currentValue === 'string' ? entry.currentValue : undefined,
          ...(recommendedValue === undefined ? {} : { recommendedValue }),
          type: 'select',
        },
      ];
    }

    return [];
  });
};
