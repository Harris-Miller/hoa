/** Workstream verbs (registry-taking, like `sessionLifecycle.ts`): each applies one change in the Hub store and rereads the Workstreams into state. */
import { Effect } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { knownLaunchTarget } from '../host/agentLaunchTarget.ts';
import { hubStore } from '../host/hubStore.ts';
import { sessionEntryKey } from '../host/sessionEntryKey.ts';
import { unifiedSessionHistoryAtom } from './backendState.atoms.ts';
import { archiveSessions, unarchiveSessions } from './sessionLifecycle.ts';
import { ensureVirtualInProject, virtualSessionAtom } from './virtualSession.atoms.ts';
import { mutateWorkstreams, pendingWorkstreamAtom, workstreamsAtom } from './workstreams.atoms.ts';

type Registry = AtomRegistry.AtomRegistry;

export const createWorkstreamIn = Effect.fn('createWorkstreamIn')(function* (registry: Registry, name: string) {
  return yield* mutateWorkstreams(registry, hubStore.createWorkstream({ name }));
});

export const renameWorkstreamIn = (registry: Registry, id: string, name: string) =>
  mutateWorkstreams(registry, hubStore.renameWorkstream({ id, name }));

export const deleteWorkstreamIn = (registry: Registry, id: string) =>
  mutateWorkstreams(registry, hubStore.deleteWorkstream({ id }));

/**
 * Archive Workstream: sets the flag, then archives every member session still in Session History. Unarchive restores all
 * members (individually archived ones included). Members missing from History are skipped.
 */
export const setWorkstreamArchivedIn = Effect.fn('setWorkstreamArchivedIn')(function* (
  registry: Registry,
  id: string,
  archived: boolean,
) {
  yield* mutateWorkstreams(registry, hubStore.setWorkstreamArchived({ archived, id }));
  const members = registry.get(workstreamsAtom).find(ws => ws.id === id)?.sessions ?? [];
  const inHistory = new Set(registry.get(unifiedSessionHistoryAtom).map(sessionEntryKey));
  const targets = members.flatMap(member => {
    const launchTarget = knownLaunchTarget(member.launchTarget);
    return launchTarget !== undefined && inHistory.has(sessionEntryKey(member))
      ? [{ launchTarget, sessionId: member.sessionId }]
      : [];
  });
  yield* archived ? archiveSessions(registry, targets) : unarchiveSessions(registry, targets);
});

/** New session in Workstream: a Virtual session in `cwd` that joins the Workstream when it materializes. */
export const startSessionInWorkstream = Effect.fn('startSessionInWorkstream')(function* (
  registry: Registry,
  id: string,
  projectId: string,
) {
  const applied = yield* ensureVirtualInProject(registry, { patchCwdIfSelectedVirtual: true, project: projectId });
  if (!applied) return;
  const blob = registry.get(virtualSessionAtom);
  registry.set(pendingWorkstreamAtom, blob === null ? null : { blobId: blob.id, workstreamId: id });
});
