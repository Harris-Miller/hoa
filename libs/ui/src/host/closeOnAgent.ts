/** `session/close` as the lifecycle and Spawned subagent sessions both issue it. */
import type { AgentCapabilities } from '@lib/hub/harness/agentCapabilities';
import type { AgentLaunchTarget } from '@lib/hub/harness/agentLaunchTarget';
import { closeSession } from '@lib/hub/harness/sessionRpc';
import { Effect } from 'effect';

/** `session/close`: fail-closed when the Agent advertises close, otherwise best-effort (it may still serve it). Never refused. */
export const closeOnAgent = (capabilities: AgentCapabilities, launchTarget: AgentLaunchTarget, sessionId: string) =>
  capabilities.sessionClose
    ? closeSession(launchTarget, sessionId)
    : Effect.asVoid(Effect.exit(closeSession(launchTarget, sessionId)));
