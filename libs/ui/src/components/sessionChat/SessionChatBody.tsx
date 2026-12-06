import { useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import type { FC, ReactNode } from 'react';

import {
  selectedAtom,
  selectedSessionIdAtom,
  selectedSessionLaunchTargetAtom,
  subagentViewAtom,
} from '../../atoms/backendState.atoms.ts';
import { useChatWidthSx } from './chatWidth.ts';
import { Composer } from './composer/Composer.tsx';
import { usePreloadSessionFsListing } from './composer/menu/usePreloadSessionFsListing.ts';
import { HandoffLineageChain } from './handoffLineage/HandoffLineageChain.tsx';
import { PendingElicitationDock } from './pendingInteractions/PendingElicitationDock.tsx';
import { SubagentView } from './SubagentView.tsx';
import { ChatTranscript } from './transcript/ChatTranscript.tsx';
import { SessionChatSurfaceProvider } from './useSessionChatSurface.tsx';

const SessionChatBodyInner: FC<{
  readonly aboveComposer?: ReactNode;
  readonly onClientError: (error: unknown) => void;
  readonly virtualEmptyState?: ReactNode;
}> = ({ aboveComposer, onClientError, virtualEmptyState }) => {
  const isVirtual = useAtomValue(selectedAtom)?._tag === 'Virtual';
  const sessionId = useAtomValue(selectedSessionIdAtom);
  const launchTarget = useAtomValue(selectedSessionLaunchTargetAtom);
  usePreloadSessionFsListing();
  const chatWidthSx = useChatWidthSx();

  return (
    <Box
      component="main"
      sx={{
        bgcolor: 'background.default',
        display: 'flex',
        flex: 1,
        flexDirection: 'column',
        gap: 0.5,
        minHeight: 0,
        minWidth: 0,
        overflow: 'hidden',
        p: 0.5,
      }}
    >
      {isVirtual || sessionId === undefined || launchTarget === undefined ? null : (
        <HandoffLineageChain launchTarget={launchTarget} onClientError={onClientError} sessionId={sessionId} />
      )}
      <ChatTranscript virtualEmptyState={virtualEmptyState} />
      <Box sx={{ ...chatWidthSx, display: 'flex', flexDirection: 'column', gap: 0.5, minWidth: 0 }}>
        <PendingElicitationDock />
        <Composer aboveComposer={aboveComposer} />
      </Box>
    </Box>
  );
};

export const SessionChatBody: FC<{
  readonly aboveComposer?: ReactNode;
  readonly onClientError: (error: unknown) => void;
  readonly virtualEmptyState?: ReactNode;
}> = props => {
  const subagentView = useAtomValue(subagentViewAtom);
  return subagentView === undefined ? (
    <SessionChatSurfaceProvider onClientError={props.onClientError}>
      <SessionChatBodyInner
        aboveComposer={props.aboveComposer}
        onClientError={props.onClientError}
        virtualEmptyState={props.virtualEmptyState}
      />
    </SessionChatSurfaceProvider>
  ) : (
    <SubagentView onClientError={props.onClientError} />
  );
};
