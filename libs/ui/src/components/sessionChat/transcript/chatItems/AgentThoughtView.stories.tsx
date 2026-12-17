import { AgentThoughtView } from './AgentThoughtView.tsx';

const meta = { title: 'Components/AgentThoughtView' };
export default meta;

export const States = () => (
  <ul className="flex max-w-xl list-none flex-col p-0">
    <AgentThoughtView text="Checking which files import the helper before renaming it." />
    <AgentThoughtView running text="Reading the reducer to see how chunks coalesce." />
    <AgentThoughtView running text="" />
    <AgentThoughtView text={'Plan:\n\n1. Read the **config**\n2. Update callers'} />
  </ul>
);
