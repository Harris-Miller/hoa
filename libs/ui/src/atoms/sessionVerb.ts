import type { BackendHarnessSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
/** Helpers shared by the Session verbs (`sessionLifecycle.ts`, `sessionTeardown.ts`, `sessionReactivation.ts`). */
import type { Registry } from '@lib/orchestration/harness/sessionVerb';
import { Effect } from 'effect';

import { selectedAtom } from './backendState.atoms.ts';
import { select } from './virtualSession.atoms.ts';

export {
  logSessionFailure,
  sessionSpan,
  usableHarness,
  usableHarnessOrSkip,
} from '@lib/orchestration/harness/sessionVerb';
export type { Registry };

export const clearSelectionOf = Effect.fnUntraced(function* (registry: Registry, sessionId: string) {
  const selected = registry.get(selectedAtom);
  if (selected?._tag === 'Session' && selected.sessionId === sessionId) {
    yield* select(registry, undefined);
  }
});

export const updateAndClearSelection = Effect.fnUntraced(function* (
  registry: Registry,
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  update: (snapshot: BackendHarnessSnapshot) => BackendHarnessSnapshot,
) {
  // Re-read: a concurrent Bind or list may have changed the snapshot while the RPC was in flight.
  updateHarnessSnapshot(registry, launchTarget, update);
  yield* clearSelectionOf(registry, sessionId);
});
