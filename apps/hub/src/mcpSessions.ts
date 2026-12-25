import { mcpToolPreapprovalMeta } from '@lib/orchestration/harness/agentCapabilities';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { McpInjection, McpSessions } from '@lib/orchestration/harness/mcpSessions';
import { HUB_TOOL_NAMES, MCP_SERVER_NAME } from '@lib/orchestration/protocol';
import type { SessionKey } from '@lib/orchestration/protocol';
import { Effect } from 'effect';

type Credential = {
  readonly launchTarget: AgentLaunchTarget;
  readonly parentSessionId?: string;
  sessionId?: string;
};

/** Hub-owned credentials share the MCP endpoint with existing forwarding clients. */
export const makeLocalMcpSessions = (url: () => string) => {
  const tokens = new Map<string, Credential>();
  const revoke = (matches: (credential: Credential, token: string) => boolean) =>
    Effect.sync(() => {
      for (const [token, credential] of tokens) {
        if (matches(credential, token)) tokens.delete(token);
      }
    });
  const sessions: McpSessions = {
    begin: (launchTarget, supportsHttp, parentSessionId) =>
      Effect.sync(() => {
        if (!supportsHttp) {
          return { abandon: Effect.void, bind: () => Effect.void, params: { mcpServers: [] } };
        }
        const token = crypto.randomUUID();
        const pending = { launchTarget, ...(parentSessionId === undefined ? {} : { parentSessionId }) };
        tokens.set(token, pending);
        const preapproval = mcpToolPreapprovalMeta(launchTarget, MCP_SERVER_NAME, HUB_TOOL_NAMES);
        return {
          abandon: revoke((_, key) => key === token),
          bind: sessionId =>
            revoke(
              (other, key) => key !== token && other.launchTarget === launchTarget && other.sessionId === sessionId,
            ).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  if (tokens.has(token)) tokens.set(token, { ...pending, sessionId });
                }),
              ),
            ),
          params: {
            mcpServers: [
              {
                headers: [{ name: 'Authorization', value: `Bearer ${token}` }],
                name: MCP_SERVER_NAME,
                type: 'http',
                url: url(),
              },
            ],
            ...(preapproval === undefined ? {} : { _meta: preapproval }),
          },
        } satisfies McpInjection;
      }),
    revokeLaunchTarget: target => revoke(credential => credential.launchTarget === target),
    revokeSession: (target, id) =>
      revoke(credential => credential.launchTarget === target && credential.sessionId === id),
  };
  return {
    has: (token: string) => tokens.has(token),
    hasSession: ({ launchTarget, sessionId }: SessionKey) =>
      [...tokens.values()].some(
        credential => credential.launchTarget === launchTarget && credential.sessionId === sessionId,
      ),
    caller: (token: string): (SessionKey & { readonly parentSessionId?: string }) | undefined => {
      const credential = tokens.get(token);
      return credential?.sessionId === undefined ? undefined : { ...credential, sessionId: credential.sessionId };
    },
    sessions,
  };
};
