import { agentLaunchTargetLabel } from '@lib/orchestration/harness/agentLaunchTarget';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';

export const composerPlaceholder = (launchTarget: AgentLaunchTarget | undefined, isVirtual: boolean): string => {
  if (launchTarget === undefined) {
    return isVirtual ? 'Choose an agent, then write a prompt…' : 'Select a session…';
  }
  const label = agentLaunchTargetLabel(launchTarget);
  return `Ask ${label} anything. @ files, $ skills, / commands`;
};
