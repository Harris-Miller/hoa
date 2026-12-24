/**
 * `@lib/ui`'s root `runBackendHarness` and `registerBackendConnection`, with this window's MCP credential operations
 * filled in. The Harness's own versions (`@lib/hub/harness`) take them explicitly.
 */
import type { AgentLaunchTarget } from '@lib/hub/harness/agentLaunchTarget';
import { runBackendHarness as runPortableHarness } from '@lib/hub/harness/backendHarness';
import type { BackendHarnessCallbacks as PortableCallbacks } from '@lib/hub/harness/backendHarness';
import { registerBackendConnection as registerPortableConnection } from '@lib/hub/harness/sessionRpc';
import type { BackendConnectionReports as PortableReports } from '@lib/hub/harness/sessionRpc';

import { hubMcpSessions } from './hubSessions.ts';

export type BackendConnectionReports = Omit<PortableReports, 'mcp'>;
export type BackendHarnessCallbacks = Omit<PortableCallbacks, 'mcp'>;

export const runBackendHarness = (launchTarget: AgentLaunchTarget, handlers: BackendHarnessCallbacks) =>
  runPortableHarness(launchTarget, { ...handlers, mcp: hubMcpSessions });

export const registerBackendConnection = (
  launchTarget: AgentLaunchTarget,
  connection: Parameters<typeof registerPortableConnection>[1],
  reports: BackendConnectionReports,
) => registerPortableConnection(launchTarget, connection, { ...reports, mcp: hubMcpSessions });
