import type { FC } from 'react';

/** "N more waiting" above a Pending interaction card: requests of the same kind queued behind the one shown. */
export const WaitingCount: FC<{ readonly count: number }> = ({ count }) =>
  count === 0 ? null : <p className="mb-1 text-xs text-muted-foreground">{count} more waiting</p>;
