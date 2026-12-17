import { Button } from '#ui/button';

import { SubagentRowView } from './SubagentRowView.tsx';

const meta = { title: 'Components/SubagentRowView' };
export default meta;

const activity = <span className="truncate text-xs text-muted-foreground">Reading src/index.ts</span>;
const base = { activity, icon: null, name: 'Worker', onOpen: () => undefined, running: 0 } as const;

export const States = () => (
  <div className="flex max-w-xl flex-col gap-1">
    <SubagentRowView {...base} modelEffort="gpt-5 · high" status="running" />
    <SubagentRowView
      {...base}
      action={
        <Button className="text-warning" size="sm" variant="ghost">
          Cancel
        </Button>
      }
      running={2}
      status="running"
    />
    <SubagentRowView {...base} status="finished" />
    <SubagentRowView {...base} status="failed" />
    <SubagentRowView {...base} status="needs_input" />
  </div>
);
