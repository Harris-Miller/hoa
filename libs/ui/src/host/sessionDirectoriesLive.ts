import type { BackendHarnessSnapshot, SessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { hasPendingInteraction } from '@lib/orchestration/harness/pendingInteractions';
import { hasWorkingSubagent } from '@lib/orchestration/harness/subagent';

/** Why an open session's Additional directories cannot be applied right now. */
export const SESSION_DIRECTORIES_BUSY_REASON = 'Unavailable while a prompt, approval, question or subagent is running';

/**
 * Whether saving a directory edit reloads the open session (desktop ADR 0027): the Agent takes directories on
 * `session/resume` / `load` and the session can be reopened. Otherwise the edit is record-only.
 */
export const appliesSessionDirectoriesLive = (snapshot: BackendHarnessSnapshot, session: SessionSnapshot): boolean => {
  const { agentCapabilities } = snapshot;
  const hasHistory = session.transcript.items.length > 0;
  return (
    session.status === 'active' &&
    agentCapabilities.sessionAdditionalDirectories &&
    ((agentCapabilities.sessionResume && hasHistory) || agentCapabilities.sessionLoad)
  );
};

/**
 * `undefined` when the open session is idle (or not open); else the tooltip reason the editor is disabled. Applies to every
 * open session, reloadable or not: a record-only edit on a busy session would leave the live session on its old list.
 */
export const sessionDirectoriesBusyReason = (
  snapshot: BackendHarnessSnapshot,
  session: SessionSnapshot,
): string | undefined =>
  session.status === 'active' &&
  (session.pendingClientRequest !== undefined ||
    hasPendingInteraction(session) ||
    hasWorkingSubagent(snapshot.subagents, session.sessionId))
    ? SESSION_DIRECTORIES_BUSY_REASON
    : undefined;

/** The edit applies by reloading, and the session is idle right now. */
export const canApplySessionDirectoriesLive = (snapshot: BackendHarnessSnapshot, session: SessionSnapshot): boolean =>
  appliesSessionDirectoriesLive(snapshot, session) && sessionDirectoriesBusyReason(snapshot, session) === undefined;
