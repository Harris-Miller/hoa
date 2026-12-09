/** Test helper: `syncExternalTrackedSessions` with the production `dropRow` (drop the session from Session History and the selection). */
import type { AtomRegistry } from 'effect/reactivity';

import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { dropSession } from '../host/harnessStateTransitions.ts';
import { updateAndClearSelection } from './sessionLifecycle.ts';
import { syncExternalTrackedSessions } from './trackedSessions/index.ts';

export const syncExternalTracked = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  isStopped?: () => boolean,
) =>
  syncExternalTrackedSessions(registry, launchTarget, {
    dropRow: (target, sessionId) =>
      updateAndClearSelection(registry, target, sessionId, current => dropSession(current, sessionId)),
    ...(isStopped === undefined ? {} : { isStopped }),
  });
