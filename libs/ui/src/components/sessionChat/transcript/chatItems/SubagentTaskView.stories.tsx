import { SubagentTaskView } from './SubagentTaskView.tsx';

const meta = { title: 'Components/SubagentTaskView' };
export default meta;

export const States = () => (
  <ul className="flex max-w-xl list-none flex-col p-0">
    <SubagentTaskView task={'Review `libs/ui` for unused exports.\n\n- Report file paths only'} />
    <SubagentTaskView task={undefined} />
    <SubagentTaskView task="   " />
  </ul>
);
