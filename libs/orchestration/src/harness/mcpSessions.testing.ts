import { Effect } from 'effect';

import type { McpSessions } from './mcpSessions.ts';

/** `McpSessions` with no hub: sessions get no MCP servers and nothing needs revoking. */
export const stubMcpSessions: McpSessions = {
  begin: () => Effect.succeed({ abandon: Effect.void, bind: () => Effect.void, params: { mcpServers: [] } }),
  revokeLaunchTarget: () => Effect.void,
  revokeSession: () => Effect.void,
};
