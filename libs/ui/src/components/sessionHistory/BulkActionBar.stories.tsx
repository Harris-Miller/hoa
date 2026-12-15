import { BulkActionBarView } from './BulkActionBar.tsx';

const meta = { title: 'Session History/BulkActionBar' };
export default meta;

const noop = () => undefined;
const handlers = { onArchive: noop, onClear: noop, onDelete: noop, onSelectAll: noop, onUnarchive: noop };

export const States = () => (
  <div className="flex w-96 flex-col gap-4">
    <BulkActionBarView {...handlers} archivableCount={0} selectedCount={0} unarchivableCount={0} />
    <BulkActionBarView {...handlers} archivableCount={2} selectedCount={2} unarchivableCount={0} />
    <BulkActionBarView {...handlers} archivableCount={1} selectedCount={3} unarchivableCount={2} />
  </div>
);
