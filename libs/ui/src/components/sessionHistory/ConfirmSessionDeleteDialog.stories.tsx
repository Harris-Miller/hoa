import { ConfirmSessionDeleteDialogView } from './ConfirmSessionDeleteDialog.tsx';

const meta = { title: 'Session History/ConfirmSessionDeleteDialog' };
export default meta;

export const AgentDeletes = () => (
  <ConfirmSessionDeleteDialogView
    agentDeletes
    onCancel={() => undefined}
    onConfirm={() => undefined}
    sessionId="0198f2a4-7c1e-7b3a-9d10-5e2f6a8b4c11"
  />
);

export const RemovedFromAppOnly = () => (
  <ConfirmSessionDeleteDialogView
    agentDeletes={false}
    onCancel={() => undefined}
    onConfirm={() => undefined}
    sessionId="0198f2a4-7c1e-7b3a-9d10-5e2f6a8b4c11"
  />
);
