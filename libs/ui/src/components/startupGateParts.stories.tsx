import { GateProgress, GateRetry } from './startupGateParts.tsx';

const meta = { title: 'Startup/Gate parts' };
export default meta;

export const Progress = () => <GateProgress label="Preparing providers…" />;
export const Retry = () => (
  <GateRetry message="Could not load settings: disk is unreadable" onRetry={() => undefined} />
);
