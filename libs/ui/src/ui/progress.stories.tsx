import { Progress } from '#ui/progress';

const meta = { title: 'UI/Progress' };
export default meta;

export const Values = () => (
  <div className="flex w-64 flex-col gap-4">
    <Progress value={0} />
    <Progress value={40} />
    <Progress value={100} />
  </div>
);
