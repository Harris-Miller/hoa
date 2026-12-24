/** User-facing "sign in with the vendor CLI" messages, shared by the launch prerequisite and bootstrap failures. */
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import type { HarnessFailure } from './harnessFailure.ts';

export type VendorAuthLaunchTarget = 'antigravity-acp' | 'claude-agent-acp' | 'codex-acp' | 'cursor-acp';

export const isVendorAuthLaunchTarget = (launchTarget: AgentLaunchTarget): launchTarget is VendorAuthLaunchTarget =>
  launchTarget === 'antigravity-acp' ||
  launchTarget === 'claude-agent-acp' ||
  launchTarget === 'codex-acp' ||
  launchTarget === 'cursor-acp';

export const notAuthenticatedMessage = (launchTarget: VendorAuthLaunchTarget): string => {
  switch (launchTarget) {
    case 'antigravity-acp':
      return '`agy` is not authenticated — run `agy acp --login`';
    case 'claude-agent-acp':
      return '`claude` is not authenticated — run `claude` and log in';
    case 'codex-acp':
      return '`codex` is not authenticated — run `codex login`';
    case 'cursor-acp':
      return '`cursor-agent` is not authenticated — run `cursor-agent login`';
  }
};

/** Phrases an adapter / CLI uses when the user simply is not signed in (narrow: ordinary errors must survive). */
const looksLikeVendorAuthFailure = (message: string): boolean =>
  /not (logged|signed) in|not authenticated|login required|sign[- ]?in required|auth(entication)?[ _-]?required/i.test(
    message,
  );

/**
 * Classify adapter / CLI text at the wire boundary: sign-in failures become instructions, everything else survives.
 * Antigravity is excluded: its signed-out state is the typed ACP `auth_required` error, never message text.
 */
export const classifyVendorAuthFailure = (
  launchTarget: Exclude<AgentLaunchTarget, 'antigravity-acp'>,
  message: string,
): HarnessFailure =>
  isVendorAuthLaunchTarget(launchTarget) && looksLikeVendorAuthFailure(message)
    ? { _tag: 'NotSignedIn', message: notAuthenticatedMessage(launchTarget) }
    : { _tag: 'Failed', message };
