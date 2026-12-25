import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { isUsablePhase } from '@lib/orchestration/harness/acpSessionBootstrap';
import { agentLaunchTargetLabel } from '@lib/orchestration/harness/agentLaunchTarget';
import { hasPendingInteraction } from '@lib/orchestration/harness/pendingInteractions';
import { describeError } from '@lib/orchestration/harness/requestError';
import { Fragment, useEffect, useMemo } from 'react';
import type { FC, ReactNode } from 'react';

import { Alert } from '#ui/alert';
import { Button } from '#ui/button';

import {
  selectedBackendHarnessBackgroundActiveAtom,
  selectedBackendHarnessPhaseAtom,
} from '../../../atoms/backendState.atoms.ts';
import { activateSessionAtomFn, respondPermissionAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import { useChatWidthClass } from '../chatWidth.ts';
import { HandoffContinuedInBlock, HandoffContinuesFromBlock } from '../handoffLineage/HandoffLineageBlocks.tsx';
import { HandoffMarkerLink } from '../handoffLineage/HandoffMarkerLink.tsx';
import { PendingPermissionCard } from '../pendingInteractions/PendingPermissionCard.tsx';
import { WaitingCount } from '../pendingInteractions/WaitingCount.tsx';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
import { ChatItemView } from './ChatItemView.tsx';
import { ForkSessionDialogHost } from './ForkFromHereButton.tsx';
import { HandoffMarkerView } from './HandoffMarkerView.tsx';
import { useTranscriptScroll } from './useTranscriptScroll.ts';
import { groupChatItems, isFoldedSubagentToolCall, isLiveRegion, isWaitToolCall } from './workRegion/groupChatItems.ts';
import { WorkRegionView } from './workRegion/WorkRegionView.tsx';

/** Scroll container for the Selected session's Chat items, pinned to the bottom until the user scrolls up. */
export const ChatTranscript: FC<{
  readonly virtualEmptyState?: ReactNode;
}> = ({ virtualEmptyState }) => {
  const { chatItems, composer, isVirtual, onClientError, selectedLaunchTarget, selectedSession } =
    useSessionChatSurface();
  const { availableCommands } = composer;
  const backendPhase = useAtomValue(selectedBackendHarnessPhaseAtom);
  const backgroundActive = useAtomValue(selectedBackendHarnessBackgroundActiveAtom);
  const activateSession = useAtomSet(activateSessionAtomFn, { mode: 'promise' });
  const respondPermission = useAtomSet(respondPermissionAtomFn, { mode: 'promise' });

  const turnOrBackgroundWorking =
    selectedSession !== undefined && (selectedSession.pendingClientRequest === 'prompt' || backgroundActive);

  const chatWidthClass = useChatWidthClass();

  const agentTitle = selectedLaunchTarget === undefined ? 'Agent' : agentLaunchTargetLabel(selectedLaunchTarget);

  // Shown under a retained transcript too, not only in the empty state.
  const activationFailure: ReactNode =
    !isVirtual &&
    selectedLaunchTarget !== undefined &&
    backendPhase !== undefined &&
    isUsablePhase(backendPhase) &&
    selectedSession?.status === 'inactive' &&
    selectedSession.defects !== undefined &&
    selectedSession.defects.length > 0 ? (
      <Alert className="flex items-center justify-between gap-2" variant="destructive">
        <span>Activation failed — {selectedSession.defects.map(describeError).join('; ')}</span>
        <Button
          onClick={() => {
            activateSession({ launchTarget: selectedLaunchTarget, sessionId: selectedSession.sessionId }).catch(
              onClientError,
            );
          }}
          size="sm"
          variant="outline"
        >
          Retry
        </Button>
      </Alert>
    ) : null;

  const emptyStateSecondary: ReactNode = (() => {
    if (isVirtual) {
      return <Alert variant="info">New session — choose an agent and project, then send a prompt to create it.</Alert>;
    }
    if (selectedLaunchTarget === undefined) {
      return <Alert variant="info">No session selected — create or select a session.</Alert>;
    }
    if (backendPhase === undefined || !isUsablePhase(backendPhase)) {
      return <Alert variant="info">Starting {agentLaunchTargetLabel(selectedLaunchTarget)} over ACP…</Alert>;
    }
    if (selectedSession === undefined) {
      return <Alert variant="info">No session selected — create or select a session.</Alert>;
    }
    if (selectedSession.status === 'activating') {
      return <Alert variant="info">Activating session…</Alert>;
    }
    if (selectedSession.status === 'inactive') {
      return activationFailure ?? <Alert variant="info">Session is inactive — select it again to activate.</Alert>;
    }
    return <Alert variant="info">{agentLaunchTargetLabel(selectedLaunchTarget)} is connected — send a prompt</Alert>;
  })();

  const groupedItems = useMemo(
    () => groupChatItems(chatItems.filter(item => !isWaitToolCall(item) && !isFoldedSubagentToolCall(item))),
    [chatItems],
  );
  const lastMarkerId = groupedItems.findLast(item => item.kind === 'handoff_marker')?.id;
  const lineageSession =
    selectedSession === undefined || isVirtual || selectedLaunchTarget === undefined
      ? undefined
      : { launchTarget: selectedLaunchTarget, sessionId: selectedSession.sessionId };
  const isChatEmpty =
    chatItems.length === 0 && (selectedSession === undefined || !hasPendingInteraction(selectedSession));
  const showVirtualEmptyState = isVirtual && virtualEmptyState !== undefined && isChatEmpty;

  const {
    onScroll,
    ref: chatScrollRef,
    repin,
  } = useTranscriptScroll(
    [chatItems, selectedSession?.pendingElicitation, selectedSession?.pendingPermission, selectedSession?.defects],
    showVirtualEmptyState,
  );

  useEffect(() => {
    repin();
  }, [repin, selectedLaunchTarget, selectedSession?.sessionId]);

  const pendingPermission = selectedSession?.pendingPermission;

  return (
    <div
      className="min-h-0 flex-1 overflow-auto bg-transparent px-1 pt-0 pb-1"
      data-testid="chat-transcript-scroll"
      onScroll={onScroll}
      ref={chatScrollRef}
    >
      <ul className={`p-0 ${chatWidthClass}`}>
        {lineageSession === undefined ? null : (
          <HandoffContinuesFromBlock onClientError={onClientError} {...lineageSession} />
        )}
        {showVirtualEmptyState ? (
          virtualEmptyState
        ) : isChatEmpty ? (
          <li className="px-4 py-2">
            <div className="text-base">No messages yet</div>
            <div className="text-sm text-muted-foreground">{emptyStateSecondary}</div>
          </li>
        ) : (
          groupedItems.map(item =>
            item.kind === 'work_region' ? (
              <WorkRegionView
                availableCommands={availableCommands}
                inFlight={isLiveRegion(item) && turnOrBackgroundWorking}
                key={`work-${item.id}`}
                region={item}
              />
            ) : item.kind === 'handoff_marker' ? (
              <Fragment key={item.id}>
                <HandoffMarkerView
                  lineageLink={
                    lineageSession === undefined ? undefined : (
                      <HandoffMarkerLink
                        isLast={item.id === lastMarkerId}
                        markerId={item.id}
                        onClientError={onClientError}
                        {...lineageSession}
                      />
                    )
                  }
                  marker={item}
                />
                {item.id === lastMarkerId && lineageSession !== undefined ? (
                  <HandoffContinuedInBlock onClientError={onClientError} {...lineageSession} />
                ) : null}
              </Fragment>
            ) : (
              <ChatItemView availableCommands={availableCommands} item={item} key={item.id} />
            ),
          )
        )}
        {isChatEmpty || activationFailure === null ? null : <li className="px-4 py-2 text-sm">{activationFailure}</li>}
        {lastMarkerId === undefined && lineageSession !== undefined ? (
          <HandoffContinuedInBlock onClientError={onClientError} {...lineageSession} />
        ) : null}
        {selectedSession !== undefined && pendingPermission !== undefined && selectedLaunchTarget !== undefined ? (
          <li className="px-2 py-2">
            <WaitingCount count={selectedSession.waitingPermissions?.length ?? 0} />
            <PendingPermissionCard
              agentTitle={agentTitle}
              onSelect={optionId => {
                respondPermission({
                  displayed: pendingPermission,
                  launchTarget: selectedLaunchTarget,
                  optionId,
                  sessionId: selectedSession.sessionId,
                }).catch(onClientError);
              }}
              request={pendingPermission.request}
            />
          </li>
        ) : null}
      </ul>
      <ForkSessionDialogHost />
    </div>
  );
};
