import { PlanEntries } from './PlanView.tsx';

const meta = { title: 'Components/PlanEntries' };
export default meta;

export const States = () => (
  <PlanEntries
    entries={[
      { content: 'Write the migration', status: 'completed' },
      { content: 'Run the suite', priority: 'high', status: 'in_progress' },
      { content: 'Open the PR', status: 'pending' },
    ]}
    id="plan"
  />
);
