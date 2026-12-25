/** Workstream verbs (registry-taking, like `sessionLifecycle.ts`): each applies one change in the Hub store and rereads the Workstreams into state. */
import { normalizeProjectDirectories } from '@lib/hoa-home/projectPaths';
import { knownLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { StoreSessionRef } from '@lib/orchestration/protocol';
import { Effect } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { hubStore } from '../host/hubStore.ts';
import { sessionEntryKey } from '../host/sessionEntryKey.ts';
import { unifiedSessionHistoryAtom } from './backendState.atoms.ts';
import { ensureProjectForPathTracked } from './projects.atoms.ts';
import { archiveSessions, unarchiveSessions } from './sessionLifecycle.ts';
import { ensureVirtualInDirectories, ensureVirtualInProject, virtualSessionAtom } from './virtualSession.atoms.ts';
import { refreshWorkspaceProject, requireProjectReady } from './workspaceFiles.atoms.ts';
import { mutateWorkstreams, pendingWorkstreamAtom, workstreamsAtom } from './workstreams.atoms.ts';

type Registry = AtomRegistry.AtomRegistry;

export const createWorkstreamIn = Effect.fn('createWorkstreamIn')(function* (registry: Registry, name: string) {
  return yield* mutateWorkstreams(registry, hubStore.createWorkstream({ name }));
});

export const renameWorkstreamIn = (registry: Registry, id: string, name: string) =>
  mutateWorkstreams(registry, hubStore.renameWorkstream({ id, name }));

/**
 * The Project a session with no Project returns under: the one at its folder's git repo root (exactly its folder outside
 * git), with its Additional directories, created when there is none. `undefined` when the session is not tracked or already
 * has a Project (read from the store, not Session History, which may not have loaded it).
 */
const projectForProjectless = Effect.fn('projectForProjectless')(function* (
  registry: Registry,
  session: StoreSessionRef,
) {
  const rows = yield* hubStore.listTrackedSessions({ launchTarget: session.launchTarget });
  const row = rows.find(candidate => candidate.sessionId === session.sessionId);
  if (row === undefined || row.projectId !== null) return undefined;
  const { additionalDirectories } = row.payload;
  const { project } = yield* ensureProjectForPathTracked(registry, {
    additionalDirectories: Array.isArray(additionalDirectories)
      ? additionalDirectories.filter((directory): directory is string => typeof directory === 'string')
      : [],
    cwd: row.cwd,
  });
  return project.id;
});

/** Orphan (Unlink), as the user asks for it: a session with no Project returns under the Project at its folder's repo root (created if needed). */
export const orphanSessionIn = Effect.fn('orphanSessionIn')(function* (registry: Registry, session: StoreSessionRef) {
  const projectId = yield* projectForProjectless(registry, session);
  return yield* mutateWorkstreams(
    registry,
    hubStore.orphanSession(projectId === undefined ? session : { ...session, projectId }),
  );
});

const DELETE_WORKSTREAM_ATTEMPTS = 3;

/**
 * Delete Workstream orphans its sessions; those with no Project first get the Project at their folder's repo root. The
 * members are read from the Hub, never the cached list, and the Hub refuses the delete when a member has no Project when
 * it runs (a session that joined, or lost its Project, meanwhile): that is retried with the members read again.
 */
export const deleteWorkstreamIn = Effect.fn('deleteWorkstreamIn')(function* (registry: Registry, id: string) {
  const attempt = Effect.gen(function* () {
    const fresh = yield* hubStore.listWorkstreams({});
    const members = fresh.find(ws => ws.id === id)?.sessions ?? [];
    yield* Effect.forEach(members, member => orphanSessionIn(registry, member), { discard: true });
    return yield* mutateWorkstreams(registry, hubStore.deleteWorkstream({ id }));
  });
  return yield* attempt.pipe(
    Effect.retry({ times: DELETE_WORKSTREAM_ATTEMPTS - 1, while: error => error._tag === 'InvalidStoreRequest' }),
  );
});

/** The Workstream default: a copy of a cwd and its Additional directories, or `null` to clear it. Existing sessions never change. */
export const setWorkstreamDefaultIn = (
  registry: Registry,
  id: string,
  value: { readonly additionalDirectories: readonly string[]; readonly cwd: string } | null,
) =>
  mutateWorkstreams(
    registry,
    hubStore.setWorkstreamDefault({
      id,
      value: value === null ? { _tag: 'none' } : { _tag: 'directories', ...value },
    }),
  );

/** What picking a Project prefills: its resolved cwd and Additional directories (a Workspace project's first folder and the rest, never the file). */
export const projectDefaultOf = Effect.fn('projectDefaultOf')(function* (registry: Registry, projectId: string) {
  yield* refreshWorkspaceProject(registry, projectId);
  const resolved = yield* requireProjectReady(registry, projectId);
  return {
    additionalDirectories: [...normalizeProjectDirectories(resolved.cwd, resolved.additionalDirectories)],
    cwd: resolved.cwd,
  };
});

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

/** Where a new Workstream session starts: a Project's resolved folders, or a directory with its Additional directories (a copy, never a link to a Project). */
export type WorkstreamSessionTarget =
  | { readonly _tag: 'project'; readonly project: string }
  | { readonly _tag: 'directory'; readonly additionalDirectories: readonly string[]; readonly cwd: string };

/** New session in Workstream: a Virtual session at `target` that joins the Workstream when it materializes. A cwd that names no Project stays without one. */
export const startSessionInWorkstream = Effect.fn('startSessionInWorkstream')(function* (
  registry: Registry,
  id: string,
  target: WorkstreamSessionTarget,
) {
  const applied =
    target._tag === 'project'
      ? yield* ensureVirtualInProject(registry, { patchCwdIfSelectedVirtual: true, project: target.project })
      : yield* ensureVirtualInDirectories(registry, target);
  if (!applied) return;
  const blob = registry.get(virtualSessionAtom);
  registry.set(
    pendingWorkstreamAtom,
    blob === null
      ? null
      : { blobId: blob.id, workstreamId: id, ...(target._tag === 'directory' ? { exactProject: true } : {}) },
  );
});

/** New session in Workstream at its default; does nothing when it has none (the menu offers the fallback then). */
export const startSessionInWorkstreamDefault = Effect.fn('startSessionInWorkstreamDefault')(function* (
  registry: Registry,
  id: string,
) {
  const ws = registry.get(workstreamsAtom).find(candidate => candidate.id === id);
  if (ws?.defaultCwd === null || ws === undefined) return;
  yield* startSessionInWorkstream(registry, id, {
    _tag: 'directory',
    additionalDirectories: ws.defaultAdditionalDirectories,
    cwd: ws.defaultCwd,
  });
});
