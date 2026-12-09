/** Workstream verbs (registry-taking, like `sessionLifecycle.ts`): each applies one change in the Hub store and rereads the Workstreams into state. */
import { normalizeProjectDirectories } from '@lib/hoa-home/projectPaths';
import type { StoreSessionRef } from '@lib/hub/protocol';
import { Effect, Schema } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { knownLaunchTarget } from '../host/agentLaunchTarget.ts';
import { hubStore } from '../host/hubStore.ts';
import { sessionEntryKey } from '../host/sessionEntryKey.ts';
import { unifiedSessionHistoryAtom } from './backendState.atoms.ts';
import { archiveSessions, unarchiveSessions } from './sessionLifecycle.ts';
import { ensureVirtualInDirectories, ensureVirtualInProject, virtualSessionAtom } from './virtualSession.atoms.ts';
import { refreshWorkspaceProject, requireProjectReady } from './workspaceFiles.atoms.ts';
import {
  mutateWorkstreams,
  orphanFromWorkstream,
  pendingWorkstreamAtom,
  workstreamsAtom,
} from './workstreams.atoms.ts';

type Registry = AtomRegistry.AtomRegistry;

export const createWorkstreamIn = Effect.fn('createWorkstreamIn')(function* (registry: Registry, name: string) {
  return yield* mutateWorkstreams(registry, hubStore.createWorkstream({ name }));
});

export const renameWorkstreamIn = (registry: Registry, id: string, name: string) =>
  mutateWorkstreams(registry, hubStore.renameWorkstream({ id, name }));

/** A session without a Project cannot go back to the Sessions Page, which lists sessions under their Project. */
export class OrphanNeedsProject extends Schema.TaggedError<OrphanNeedsProject>()('OrphanNeedsProject', {
  message: Schema.String,
}) {}

/** The sessions among `sessions` the Hub store holds with no Project (read from the store, not Session History, which may not have loaded them). */
const withoutProject = Effect.fn('withoutProject')(function* (sessions: readonly StoreSessionRef[]) {
  const projectless = new Set<string>();
  for (const launchTarget of new Set(sessions.map(session => session.launchTarget))) {
    const rows = yield* hubStore.listTrackedSessions({ launchTarget });
    for (const row of rows) {
      if (row.projectId === null) projectless.add(sessionEntryKey({ launchTarget, sessionId: row.sessionId }));
    }
  }
  return sessions.filter(session => projectless.has(sessionEntryKey(session)));
});

/** Orphan, as the user asks for it: blocked for a session with no Project (it has no Project to return under). */
export const orphanSessionIn = Effect.fn('orphanSessionIn')(function* (registry: Registry, session: StoreSessionRef) {
  if ((yield* withoutProject([session])).length > 0) {
    return yield* new OrphanNeedsProject({
      message:
        'This session has no Project, so it has nowhere to return to on the Sessions Page. Keep it in the Workstream, or delete it.',
    });
  }
  return yield* orphanFromWorkstream(registry, session);
});

/** Delete Workstream orphans its sessions, so it is blocked while it owns a session with no Project. */
export const deleteWorkstreamIn = Effect.fn('deleteWorkstreamIn')(function* (registry: Registry, id: string) {
  const members = registry.get(workstreamsAtom).find(ws => ws.id === id)?.sessions ?? [];
  if ((yield* withoutProject(members)).length > 0) {
    return yield* new OrphanNeedsProject({
      message:
        'This Workstream owns sessions with no Project, which would have nowhere to return to. Delete those sessions first.',
    });
  }
  return yield* mutateWorkstreams(registry, hubStore.deleteWorkstream({ id }));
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
