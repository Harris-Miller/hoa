import type { McpServer } from '@lib/effect-acp';
import type { Effect } from 'effect';

import type { AgentLaunchTarget } from './agentLaunchTarget.ts';

/** What one session RPC's params carry for the hub: its MCP servers, and any provider `_meta` that goes with them. */
export type McpParams = { readonly _meta?: Record<string, unknown>; readonly mcpServers: McpServer[] };

/** The hub's part of one session RPC's params, plus how to finish (bind) or undo (abandon) the credential behind it. */
export type McpInjection = {
  readonly abandon: Effect.Effect<void>;
  /** Record the session's status once its id is known (the RPC succeeded). */
  readonly bind: (sessionId: string) => Effect.Effect<void>;
  /** Spread into the session RPC's params. */
  readonly params: McpParams;
};

/** The window-owned MCP credential operations a Backend connection needs. */
export type McpSessions = {
  readonly begin: (
    launchTarget: AgentLaunchTarget,
    agentSupportsHttpMcp: boolean,
    parentSessionId?: string,
  ) => Effect.Effect<McpInjection>;
  readonly revokeLaunchTarget: (launchTarget: AgentLaunchTarget) => Effect.Effect<void>;
  readonly revokeSession: (launchTarget: AgentLaunchTarget, sessionId: string) => Effect.Effect<void>;
};
