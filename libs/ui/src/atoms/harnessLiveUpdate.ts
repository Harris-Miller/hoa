import type { AtomRegistry } from 'effect/reactivity';

import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { applyLiveSessionUpdate } from '../host/harnessStateTransitions.ts';
import { setSubagentParent } from '../host/sessionRpc.ts';
import { modifyHarnessSnapshot } from './harnessSnapshot.ts';

/**
 * Apply live `session/update`s to a launch target's snapshot in order, as one write, then record the Subagent
 * parents the updates linked. The one path both a single update and a flushed run of streamed text go through.
 */
export const applyLiveSessionUpdates = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  updates: readonly { readonly sessionId: string; readonly update: unknown }[],
): void => {
  const linked = modifyHarnessSnapshot(registry, launchTarget, current => {
    let snapshot = current;
    const links: { readonly childId: string; readonly parentId: string }[] = [];
    for (const { sessionId, update } of updates) {
      const applied = applyLiveSessionUpdate(snapshot, sessionId, update);
      ({ snapshot } = applied);
      if (applied.linked !== undefined) {
        links.push(applied.linked);
      }
    }
    return [links, snapshot];
  });
  for (const link of linked) {
    setSubagentParent(launchTarget, link.childId, link.parentId);
  }
};
