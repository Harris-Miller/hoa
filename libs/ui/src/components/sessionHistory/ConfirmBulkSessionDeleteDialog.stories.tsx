import { ConfirmBulkSessionDeleteDialog } from './ConfirmBulkSessionDeleteDialog.tsx';

const meta = { title: 'Session History/ConfirmBulkSessionDeleteDialog' };
export default meta;

export const TwoSessions = () => (
  <ConfirmBulkSessionDeleteDialog count={2} onCancel={() => undefined} onConfirm={() => undefined} />
);

export const OneSession = () => (
  <ConfirmBulkSessionDeleteDialog count={1} onCancel={() => undefined} onConfirm={() => undefined} />
);
