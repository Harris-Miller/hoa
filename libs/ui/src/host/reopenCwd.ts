/**
 * The **Reopen cwd** (desktop glossary): where a moved or relocated session is next reopened. It is saved beside the
 * original Session cwd, so saving it says nothing about what the agent has stored.
 */
import { isSessionActiveOrActivating } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { SessionStatus } from '@lib/orchestration/harness/acpSessionBootstrap';
import { effectiveCwdOf, honorsReopenCwd } from '@lib/orchestration/harness/sessionLifecycle';

type Cwds = { readonly cwd: string; readonly reopenCwd?: string | null | undefined };

export { effectiveCwdOf, honorsReopenCwd };

/** An open session still running in the folder it had before a move. */
export const needsReopen = (
  session: { readonly cwd?: string; readonly status: SessionStatus } | undefined,
  entry: Cwds,
): boolean =>
  session !== undefined &&
  isSessionActiveOrActivating(session.status) &&
  session.cwd !== undefined &&
  session.cwd !== effectiveCwdOf(entry);
