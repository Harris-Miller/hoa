import { TrackedConflictToastView } from './TrackedConflictToastView.tsx';

const meta = { title: 'Feedback/TrackedConflictToastView' };
export default meta;

const noop = () => undefined;
const base = { failed: false, onKeepTheirs: noop, onRetry: noop, retrying: false };
const message = 'Another window changed the same title of a session. Its value was kept.';

export const Conflict = () => <TrackedConflictToastView {...base} message={message} />;
export const MoreConflicts = () => <TrackedConflictToastView {...base} message={`${message} (2 more)`} />;
export const Retrying = () => <TrackedConflictToastView {...base} message={message} retrying />;
export const RetryFailed = () => (
  <TrackedConflictToastView {...base} failed message="Could not save your change yet; it is still pending." />
);
