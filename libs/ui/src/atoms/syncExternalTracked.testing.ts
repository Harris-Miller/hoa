import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
/** Test helper: `syncExternalTrackedSessions` with the production `dropRow` (drop the session from Session History and the selection). */
import type { AtomRegistry } from 'effect/reactivity';

import { dropTrackedRow } from './harnessHydration.ts';
import { syncExternalTrackedSessions } from './trackedSessions/index.ts';

export const syncExternalTracked = (registry: AtomRegistry.AtomRegistry, launchTarget: AgentLaunchTarget) =>
  syncExternalTrackedSessions(registry, launchTarget, { dropRow: dropTrackedRow(registry) });
