import type { UnifiedHistoryEntry } from '@lib/ui';
import { sessionEntryKey } from '@lib/ui';

/**
 * Whether the Workstreams page keeps `sessionId` selected (on `launchTarget`: a session id alone is only unique per launch
 * target). A session a Workstream owns stays. One no Workstream owns normally goes, but stays while it is part of a Handoff
 * lineage (a lineage link may open a counterpart no Workstream owns), and while a Handoff is running: its target is selected
 * in the foreground as its first prompt is sent, before the lineage is recorded on completion.
 */
export const keepSelectionOnPage = ({
  handoffRunning,
  history,
  launchTarget,
  owned,
  sessionId,
}: {
  readonly handoffRunning: boolean;
  readonly history: readonly UnifiedHistoryEntry[];
  readonly launchTarget: string | undefined;
  readonly owned: ReadonlySet<string>;
  readonly sessionId: string;
}): boolean => {
  const entry = history.find(row => row.launchTarget === launchTarget && row.sessionId === sessionId);
  if (entry === undefined) return false;
  return (
    owned.has(sessionEntryKey(entry)) ||
    entry.handoffFrom !== undefined ||
    entry.handoffTo !== undefined ||
    handoffRunning
  );
};
