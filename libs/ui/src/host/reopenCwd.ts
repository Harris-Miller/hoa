/**
 * The **Reopen cwd** (desktop glossary): where a moved or relocated session is next reopened. It is saved beside the
 * original Session cwd, so saving it says nothing about what the agent has stored.
 */
import { isSessionActiveOrActivating } from '@lib/hub/harness/acpSessionBootstrap';
import type { SessionStatus } from '@lib/hub/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/hub/harness/agentLaunchTarget';

type Cwds = { readonly cwd: string; readonly reopenCwd?: string | null | undefined };

/**
 * Providers verified to run a reopened session in a different folder, with its transcript, over both `session/load` and
 * `session/resume` (claude-agent-acp 0.119.2, codex-acp 2.17.0). Add one only after checking its real runtime.
 */
const HONORS_REOPEN_CWD: ReadonlySet<AgentLaunchTarget> = new Set(['claude-agent-acp', 'codex-acp']);

export const honorsReopenCwd = (launchTarget: AgentLaunchTarget): boolean => HONORS_REOPEN_CWD.has(launchTarget);

/** The folder the session belongs in now: its Reopen cwd, else its Session cwd. */
export const effectiveCwdOf = (session: Cwds): string => session.reopenCwd ?? session.cwd;

/** An open session still running in the folder it had before a move. */
export const needsReopen = (
  session: { readonly cwd?: string; readonly status: SessionStatus } | undefined,
  entry: Cwds,
): boolean =>
  session !== undefined &&
  isSessionActiveOrActivating(session.status) &&
  session.cwd !== undefined &&
  session.cwd !== effectiveCwdOf(entry);
