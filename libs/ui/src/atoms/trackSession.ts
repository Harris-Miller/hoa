/**
 * Tracking a session: the row joins Session History (the persister writes its Tracked session row, with the Project and
 * origin recorded here) and, in VS Code, the window's Workspace cwd becomes a Project.
 */
import { Effect } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import type { NormalizedSessionInfo } from '../host/acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { inferProjectOrWorktree } from '../host/gitWorktree.ts';
import { upsertIntoSnapshot } from '../host/harnessStateTransitions.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { projectsAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { registerPendingCreate } from './trackedSessions/index.ts';
import type { PendingCreate, PendingMembership } from './trackedSessions/index.ts';
import { ensureWorkspaceProject, foldWindowProject } from './workspaceProject.ts';

/** `projectId` is the Project the caller knows (the Virtual session's, a Handoff's destination); otherwise inferred. Exclusive with `inheritFrom`. */
export type TrackOptions = PendingCreate;

/** The Project a session being tracked belongs to: the caller's, the window's (VS Code), its source's (Handoff, fork), else the one its cwd names, or (a linked git worktree) the Project of its repo. */
const projectOfNewSession = (
  registry: AtomRegistry.AtomRegistry,
  historyEntry: NormalizedSessionInfo,
  options: TrackOptions,
) =>
  Effect.gen(function* () {
    if (options.projectId !== undefined) return options.projectId;
    if (options.inheritFrom !== undefined) {
      const source = options.inheritFrom;
      const entry = registry
        .get(backendHarnessSnapshotAtom(source.launchTarget as AgentLaunchTarget))
        .sessionHistory.find(row => row.sessionId === source.sessionId);
      return entry?.projectId;
    }
    yield* foldWindowProject(registry);
    const window = yield* ensureWorkspaceProject(registry, historyEntry.cwd);
    if (window !== undefined) return window;
    const owner = yield* inferProjectOrWorktree(registry.get(projectsAtom), historyEntry, {
      exact: options.projectMatch === 'exact',
      windowOnly: registry.get(sessionListScopeAtom)._tag === 'Cwd',
    });
    return owner?.id;
  });

/**
 * Tracks a created, forked or handed-off session: finds its Project, registers how it came to exist, then upserts its
 * row with that Project.
 * Finding the Project makes the Workspace cwd a Project first (VS Code), only when neither `projectId` nor `inheritFrom`
 * is given.
 */
export const trackSession = Effect.fn('trackSession')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  historyEntry: NormalizedSessionInfo,
  options: TrackOptions = { origin: 'unknown' },
) {
  const projectId = yield* projectOfNewSession(registry, historyEntry, options);
  const membership: PendingMembership =
    options.inheritFrom !== undefined
      ? { inheritFrom: options.inheritFrom }
      : options.projectMatch === 'exact' && projectId === undefined
        ? { projectless: true }
        : {};
  registerPendingCreate(launchTarget, historyEntry.sessionId, {
    origin: options.origin,
    ...(options.workstreamId === undefined ? {} : { workstreamId: options.workstreamId }),
    ...membership,
  });
  updateHarnessSnapshot(registry, launchTarget, current =>
    upsertIntoSnapshot(current, {
      historyEntry: projectId === undefined ? historyEntry : { ...historyEntry, projectId },
    }),
  );
});
