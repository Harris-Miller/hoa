import type { Selected } from '../atoms/backendState.atoms.ts';
import type { VirtualSession } from '../atoms/virtualSession.atoms.ts';
import { isSessionActiveOrActivating, resolveSessionCwd } from './acpSessionBootstrap.ts';
import type { BackendHarnessSnapshot } from './acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';

/** A session's cwd: snapshot cwd, else its History row's cwd (ADR 0005 resolve). One rule for Project membership. */
export const sessionCwdInSnapshot = (snapshot: BackendHarnessSnapshot, sessionId: string): string | undefined =>
  resolveSessionCwd(
    sessionId in snapshot.sessions ? snapshot.sessions[sessionId].cwd : undefined,
    snapshot.sessionHistory.find(entry => entry.sessionId === sessionId)?.cwd,
  );

/** A session's Project: its History row's stored `projectId` (every live or tracked session has a row). */
export const sessionProjectIdInSnapshot = (snapshot: BackendHarnessSnapshot, sessionId: string): string | undefined =>
  snapshot.sessionHistory.find(entry => entry.sessionId === sessionId)?.projectId;

/** An ACP session on one launch target. */
export type SessionTarget = { readonly launchTarget: AgentLaunchTarget; readonly sessionId: string };

export type ProjectMembership = {
  readonly activeSessions: readonly SessionTarget[];
  readonly selectedInProject: boolean;
  readonly virtualBoundInProject: boolean;
};

/**
 * Which sessions belong to the Project `projectId` (or any of the Projects, for a folded group). One rule: a session's Project is its History row's stored `projectId`,
 * falling back to the Virtual blob's only for the Bound Virtual session.
 * Live Spawned subagent children (`isSpawnedChild`) are not counted: they close with their parent.
 * A Virtual draft with no Bound session is not a session on the agent: never counted, never bound in the Project.
 */
export const projectMembership = (
  snapshots: readonly { readonly launchTarget: AgentLaunchTarget; readonly snapshot: BackendHarnessSnapshot }[],
  virtual: Pick<VirtualSession, 'launchTarget' | 'projectId' | 'sessionId'> | null | undefined,
  selected: Selected | undefined,
  projectId: string | readonly string[],
  isSpawnedChild: (session: SessionTarget) => boolean,
): ProjectMembership => {
  const projectIds = new Set(typeof projectId === 'string' ? [projectId] : projectId);
  const inProject = (launchTarget: AgentLaunchTarget, snapshot: BackendHarnessSnapshot, sessionId: string) => {
    const owner =
      sessionProjectIdInSnapshot(snapshot, sessionId) ??
      (virtual?.launchTarget === launchTarget && virtual.sessionId === sessionId ? virtual.projectId : undefined);
    return owner !== undefined && projectIds.has(owner);
  };
  const activeSessions = snapshots.flatMap(({ launchTarget, snapshot }) =>
    Object.values(snapshot.sessions).flatMap(session =>
      isSessionActiveOrActivating(session.status) &&
      inProject(launchTarget, snapshot, session.sessionId) &&
      !isSpawnedChild({ launchTarget, sessionId: session.sessionId })
        ? [{ launchTarget, sessionId: session.sessionId }]
        : [],
    ),
  );
  const boundSessionId = virtual?.sessionId;
  const virtualBoundInProject =
    boundSessionId !== undefined &&
    snapshots.some(
      ({ launchTarget, snapshot }) =>
        virtual?.launchTarget === launchTarget && inProject(launchTarget, snapshot, boundSessionId),
    );
  const selectedInProject =
    selected?._tag === 'Session' &&
    snapshots.some(({ launchTarget, snapshot }) => inProject(launchTarget, snapshot, selected.sessionId));
  return { activeSessions, selectedInProject, virtualBoundInProject };
};
