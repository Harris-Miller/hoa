import { SubagentStatusIndicator } from './SubagentStatusIndicator.tsx';

const meta = { title: 'Components/SubagentStatusIndicator' };
export default meta;

export const States = () => (
  <div className="flex items-center gap-4">
    <SubagentStatusIndicator status="running" />
    <SubagentStatusIndicator status="finished" />
    <SubagentStatusIndicator status="failed" />
    <SubagentStatusIndicator status="cancelled" />
    <SubagentStatusIndicator status="unknown" />
    <SubagentStatusIndicator status="needs_input" />
  </div>
);
