import { useAtomSet, useAtomValue } from '@effect/atom-react';
import {
  handoffRunningAtom,
  ownedSessionKeysAtom,
  PANEL_HEADER_HEIGHT,
  pendingWorkstreamAtom,
  selectedAtom,
  selectedSessionLaunchTargetAtom,
  SessionChatBody,
  SessionHeader,
  unifiedSessionHistoryAtom,
  virtualSessionAtom,
} from '@lib/ui';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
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
  const setSelected = useAtomSet(selectedAtom);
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
      setSelected(undefined);
    }
  }, [selected, selectedLaunchTarget, allHistory, owned, handoffRunning, pending, setSelected, setPending]);

  // Leaving the page abandons a pending "New session in ›" join.
  useEffect(
    () => () => {
      setPending(null);
    },
    [setPending],
  );

  const shownSelected = selected?._tag === 'Virtual' && !virtualHere ? undefined : selected;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, overflow: 'hidden' }}>
      <Box
        sx={{
          alignItems: 'center',
          bgcolor: 'background.paper',
          display: 'flex',
          flexShrink: 0,
          gap: 1,
          height: PANEL_HEADER_HEIGHT,
          px: 2,
        }}
      >
        <OpenLeftPanelButton />
        {shownSelected === undefined ? null : (
          <SessionHeader onClientError={onClientError} titleClassName="text-xl font-medium" />
        )}
      </Box>
      {shownSelected === undefined ? (
        <Box sx={{ alignItems: 'center', display: 'flex', flex: 1, justifyContent: 'center', p: 4 }}>
          <Typography color="text.secondary" variant="body2">
            Pick a session.
          </Typography>
        </Box>
      ) : (
        <SessionChatBody onClientError={onClientError} />
      )}
    </Box>
  );
};
