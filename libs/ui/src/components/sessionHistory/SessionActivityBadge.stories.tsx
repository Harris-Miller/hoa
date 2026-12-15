import { SessionActivityBadge } from './SessionActivityBadge.tsx';

const meta = { title: 'Session History/SessionActivityBadge' };
export default meta;

export const States = () => (
  <div className="flex items-center gap-3">
    <SessionActivityBadge state="running" />
    <SessionActivityBadge state="requires_action" />
    <SessionActivityBadge state="error" />
  </div>
);
