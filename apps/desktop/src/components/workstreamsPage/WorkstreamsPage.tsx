import { useAtomSet, useAtomValue } from '@effect/atom-react';
import {
  clearSelectedAtomFn,
  handoffRunningAtom,
  ownedSessionKeysAtom,
  pendingWorkstreamAtom,
  selectedAtom,
  selectedSessionLaunchTargetAtom,
  SessionChatBody,
  SessionHeader,
  unifiedSessionHistoryAtom,
  virtualSessionAtom,
} from '@lib/ui';
import { useEffect } from 'react';
import type { FC } from 'react';

import { OpenLeftPanelButton } from '../pagesLayout/OpenLeftPanelButton.tsx';
import { usePagesLayout } from '../pagesLayout/PagesLayoutContext.ts';
import { keepSelectionOnPage } from './keepSelectionOnPage.ts';

/** The Workstreams Page's main pane; its list lives in the shared left panel (`WorkstreamsLeftPanel`). */
export const WorkstreamsPage: FC = () => {
  const { onClientError } = usePagesLayout();
  const allHistory = useAtomValue(unifiedSessionHistoryAtom);
  const selected = useAtomValue(selectedAtom);
  const clearSelected = useAtomSet(clearSelectedAtomFn);
  const selectedLaunchTarget = useAtomValue(selectedSessionLaunchTargetAtom);
  const handoffRunning = useAtomValue(handoffRunningAtom);
  const owned = useAtomValue(ownedSessionKeysAtom);
  const pending = useAtomValue(pendingWorkstreamAtom);
  const setPending = useAtomSet(pendingWorkstreamAtom);
  const virtualBlob = useAtomValue(virtualSessionAtom);

  // A Virtual draft is on this page only when "New session in ›" started it (it has a pending Workstream).
  const virtualHere = pending !== null && virtualBlob?.id === pending.blobId;

  // A Selected session no Workstream owns is not on this page: clear it (see `keepSelectionOnPage` for the exceptions). A
  // Virtual draft nobody started here is only hidden (see `shownSelected`); the Sessions Page keeps it.
  useEffect(() => {
    if (selected?._tag === 'Virtual') return;
    if (pending !== null) setPending(null);
    if (selected?._tag !== 'Session') return;
    if (
      !keepSelectionOnPage({
        handoffRunning,
        history: allHistory,
        launchTarget: selectedLaunchTarget,
        owned,
        sessionId: selected.sessionId,
      })
    ) {
      clearSelected(undefined);
    }
  }, [selected, selectedLaunchTarget, allHistory, owned, handoffRunning, pending, clearSelected, setPending]);

  // Leaving the page abandons a pending "New session in ›" join.
  useEffect(
    () => () => {
      setPending(null);
    },
    [setPending],
  );

  const shownSelected = selected?._tag === 'Virtual' && !virtualHere ? undefined : selected;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="h-panel-header flex shrink-0 items-center gap-2 bg-card px-4">
        <OpenLeftPanelButton />
        {shownSelected === undefined ? null : (
          <SessionHeader onClientError={onClientError} titleClassName="text-xl font-medium" />
        )}
      </div>
      {shownSelected === undefined ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <p className="text-sm text-muted-foreground">Pick a session.</p>
        </div>
      ) : (
        <SessionChatBody onClientError={onClientError} />
      )}
    </div>
  );
};
