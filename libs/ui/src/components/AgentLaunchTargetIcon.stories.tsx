import { MOUNTED_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';

import { AgentLaunchTargetIcon } from './AgentLaunchTargetIcon.tsx';

const meta = { title: 'Agents/AgentLaunchTargetIcon' };
export default meta;

export const AllTargets = () => (
  <div className="flex items-center gap-3">
    {MOUNTED_AGENT_LAUNCH_TARGETS.map(launchTarget => (
      <AgentLaunchTargetIcon key={launchTarget} launchTarget={launchTarget} />
    ))}
  </div>
);

export const Large = () => <AgentLaunchTargetIcon launchTarget="claude-agent-acp" size={32} />;
