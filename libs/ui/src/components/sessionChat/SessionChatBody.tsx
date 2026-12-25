import { useAtomValue } from '@effect/atom-react';
import { Atom } from 'effect/reactivity';
import type { FC, ReactNode } from 'react';

import {
  selectedAtom,
  selectedPendingReopenAtom,
  selectedSessionIdAtom,
  selectedSessionLaunchTargetAtom,
  subagentViewAtom,
} from '../../atoms/backendState.atoms.ts';
import { hubFeedsAtom, hubSessionModeAtom, sessionFeed } from '../../host/hubControl.ts';
import { useChatWidthClass } from './chatWidth.ts';
import { Composer } from './composer/Composer.tsx';
import { usePreloadSessionFsListing } from './composer/menu/usePreloadSessionFsListing.ts';
import { HandoffLineageChain } from './handoffLineage/HandoffLineageChain.tsx';
import { PendingElicitationDock } from './pendingInteractions/PendingElicitationDock.tsx';
import { SessionChatSurfaceProvider } from './SessionChatSurfaceProvider.tsx';
import { SubagentView } from './SubagentView.tsx';
import { ChatTranscript } from './transcript/ChatTranscript.tsx';

const chatUpdatingAtom = Atom.make(get => {
  if (!get(hubSessionModeAtom) || get(selectedAtom)?._tag !== 'Session') return false;
  const sessionId = get(selectedSessionIdAtom);
  const launchTarget = get(selectedSessionLaunchTargetAtom);
  return (
    sessionId !== undefined &&
    launchTarget !== undefined &&
    sessionFeed(get(hubFeedsAtom), { launchTarget, sessionId })?.recovering !== false
  );
});

const SessionChatBodyInner: FC<{
  readonly aboveComposer?: ReactNode;
  readonly onClientError: (error: unknown) => void;
  readonly virtualEmptyState?: ReactNode;
}> = ({ aboveComposer, onClientError, virtualEmptyState }) => {
  const isVirtual = useAtomValue(selectedAtom)?._tag === 'Virtual';
  const sessionId = useAtomValue(selectedSessionIdAtom);
  const launchTarget = useAtomValue(selectedSessionLaunchTargetAtom);
  const updating = useAtomValue(chatUpdatingAtom);
  const pendingReopen = useAtomValue(selectedPendingReopenAtom);
  usePreloadSessionFsListing();
  const chatWidthClass = useChatWidthClass();

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-1 overflow-hidden bg-background p-1">
      {isVirtual || sessionId === undefined || launchTarget === undefined ? null : (
        <HandoffLineageChain launchTarget={launchTarget} onClientError={onClientError} sessionId={sessionId} />
      )}
      {pendingReopen === undefined ? null : (
        <p className="px-2 text-xs break-all text-muted-foreground" role="status">
          {pendingReopen}
        </p>
      )}
      {updating ? (
        <p className="px-2 text-xs text-muted-foreground" role="status">
          Updating conversation…
        </p>
      ) : null}
      <ChatTranscript virtualEmptyState={virtualEmptyState} />
      <div className={`flex min-w-0 flex-col gap-1 ${chatWidthClass}`}>
        <PendingElicitationDock />
        <Composer aboveComposer={aboveComposer} />
      </div>
    </main>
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
