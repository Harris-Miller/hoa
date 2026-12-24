import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';

import type { HandoffLineageRef } from '../../../host/handoffLineage.ts';

/** Where a lineage link points; `title` is `undefined` when the session is gone from History. */
export type LineageTarget = {
  readonly available: boolean;
  readonly launchTarget: AgentLaunchTarget;
  readonly sessionId: string;
  readonly title: string | undefined;
};

export const refTarget = (ref: HandoffLineageRef): LineageTarget => ({
  available: ref.entry !== undefined,
  launchTarget: ref.launchTarget,
  sessionId: ref.sessionId,
  title: ref.entry?.title,
});
