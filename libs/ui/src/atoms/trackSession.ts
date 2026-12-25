import type { NormalizedSessionInfo } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { upsertIntoSnapshot } from '@lib/orchestration/harness/harnessStateTransitions';
/**
 * Tracking a session: the row joins Session History (the persister writes its Tracked session row, with the Project and
 * origin recorded here) and, in VS Code, the window's Workspace cwd becomes a Project.
 */
import { Effect, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { inferProjectInRepo } from '../host/gitRepoRoot.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { ensureProjectForPathTracked } from './projects.atoms.ts';
import { projectsAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { registerPendingCreate } from './trackedSessions/index.ts';
import type { PendingCreate, PendingMembership } from './trackedSessions/index.ts';
import { ensureWorkspaceProject } from './workspaceProject.ts';

/** `projectId` is the Project the caller knows (the Virtual session's, a Handoff's destination); otherwise inferred. Exclusive with `inheritFrom`. */
export type TrackOptions = PendingCreate;

/** The Project a session being tracked belongs to: the caller's, the window's (VS Code), its source's (Handoff, fork), else the Project at its cwd's git repo root (a linked worktree or subfolder maps to it; desktop creates it when there is none), else the one its cwd names. */
export const projectOfNewSession = (
  registry: AtomRegistry.AtomRegistry,
  historyEntry: Pick<NormalizedSessionInfo, 'cwd' | 'additionalDirectories' | 'workspaceFile'>,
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
    const window = yield* ensureWorkspaceProject(registry, historyEntry.cwd);
    if (window !== undefined) return window;
    const found = yield* inferProjectInRepo(registry.get(projectsAtom), historyEntry, {
      exact: options.projectMatch === 'exact',
      windowOnly: registry.get(sessionListScopeAtom)._tag === 'Cwd',
    });
    if (found.project !== undefined) return found.project.id;
    // Desktop: a session in a git folder with no Project at the repo root creates that Project (with the session's Additional directories).
    if (!found.mapped || registry.get(sessionListScopeAtom)._tag !== 'Projects') return undefined;
    return yield* ensureProjectForPathTracked(registry, {
      additionalDirectories: historyEntry.additionalDirectories,
      cwd: found.folder,
    }).pipe(
      Effect.map(result => result.project.id),
      Effect.catchCause(cause =>
        Effect.logWarning('creating the repo root Project failed', Redacted.make(cause)).pipe(Effect.as(undefined)),
      ),
    );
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
