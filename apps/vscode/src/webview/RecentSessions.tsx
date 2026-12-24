import { useAtomValue } from '@effect/atom-react';
import { listedSessionHistoryAtom, recentSessions } from '@lib/ui';
import type { FC } from 'react';

import { SessionRows } from './SessionRows.tsx';

const RECENT_LIMIT = 5;

/** Empty Virtual Chat slot: newest unarchived Sessions of the window's Project. Renders inside a `List`. */
export const RecentSessions: FC = () => {
  const sessions = recentSessions(useAtomValue(listedSessionHistoryAtom), RECENT_LIMIT);

  if (sessions.length === 0) {
    return null;
  }

  return (
    <>
      <li className="px-4 py-2 text-sm font-medium text-muted-foreground">Recent sessions</li>
      <SessionRows selectedSessionId={undefined} sessions={sessions} />
    </>
  );
};
