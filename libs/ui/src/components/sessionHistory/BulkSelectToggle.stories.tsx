import { BulkSelectToggle } from './BulkSelectToggle.tsx';

const meta = { title: 'Session History/BulkSelectToggle' };
export default meta;

export const States = () => (
  <div className="flex gap-2">
    <BulkSelectToggle active={false} onToggle={() => undefined} />
    <BulkSelectToggle active onToggle={() => undefined} />
    <BulkSelectToggle active={false} disabled onToggle={() => undefined} />
  </div>
);
