import { useAtomValue } from '@effect/atom-react';
import { recentSessionsForCwd, sessionCwdAtom, unifiedSessionHistoryAtom } from '@lib/ui';
import type { FC } from 'react';

import { SessionRows } from './SessionRows.tsx';

const RECENT_LIMIT = 5;

/** Empty Virtual Chat slot: newest unarchived Sessions for this Workspace cwd. Renders inside a `List`. */
export const RecentSessions: FC = () => {
  const sessions = recentSessionsForCwd(
    useAtomValue(unifiedSessionHistoryAtom),
    useAtomValue(sessionCwdAtom),
    RECENT_LIMIT,
  );

  if (sessions.length === 0) {
    return null;
  }

  return (
    <>
      <li className="list-none px-4 py-2 text-sm font-medium text-muted-foreground">Recent sessions</li>
      <SessionRows selectedSessionId={undefined} sessions={sessions} />
    </>
  );
};
