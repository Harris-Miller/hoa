import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { SessionConfiguration } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import {
  canCancelSubagent,
  getSubagent,
  SUBAGENT_FALLBACK_NAME,
  subagentAncestry,
  subagentLaunchTarget,
  subagentStatus,
  subagentTranscriptItems,
} from '@lib/orchestration/harness/subagent';
import type { FC } from 'react';

import { Button } from '#ui/button';

import {
  backendHarnessSnapshotAtom,
  configOptionIndexByLaunchTargetAtom,
  viewedSubagentAtom,
} from '../../atoms/backendState.atoms.ts';
import { respondElicitationAtomFn, respondPermissionAtomFn } from '../../atoms/boundHarnessAtoms.ts';
import type { ElicitationReply } from '../../atoms/chat.atoms.ts';
import { sessionHeaderAtom } from '../../atoms/sessionHeader.atoms.ts';
import { useChatWidthClass } from './chatWidth.ts';
import { PendingElicitationCard } from './pendingInteractions/PendingElicitationCard.tsx';
import { PendingPermissionCard } from './pendingInteractions/PendingPermissionCard.tsx';
import { WaitingCount } from './pendingInteractions/WaitingCount.tsx';
import { SubagentDock } from './SubagentDock.tsx';
import { SubagentStatusIndicator } from './transcript/chatItems/SubagentStatusIndicator.tsx';
import { SubagentTaskView } from './transcript/chatItems/SubagentTaskView.tsx';
import { ChatItemView } from './transcript/ChatItemView.tsx';
import { useCancelSubagent } from './useCancelSubagent.ts';

/** Stable empty configuration: Native subagents report none. */
const EMPTY_CONFIGURATION: SessionConfiguration = [];

const SubagentViewBody: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly viewed: {
    readonly childId: string;
    readonly selectedLaunchTarget: AgentLaunchTarget;
    readonly rootSessionId: string;
  };
}> = ({ onClientError, viewed }) => {
  const setViewed = useAtomSet(viewedSubagentAtom);
  const snapshot = useAtomValue(backendHarnessSnapshotAtom(viewed.selectedLaunchTarget));
  const configOptionIndexes = useAtomValue(configOptionIndexByLaunchTargetAtom);
  const chatWidthClass = useChatWidthClass();
  const { cancel, cancelRequested } = useCancelSubagent(viewed.selectedLaunchTarget, viewed.childId, onClientError);
  const respondPermission = useAtomSet(respondPermissionAtomFn, { mode: 'promise' });
  const respondElicitation = useAtomSet(respondElicitationAtomFn, { mode: 'promise' });
  const rootTitle = useAtomValue(sessionHeaderAtom).title;
  const crumbs = subagentAncestry(snapshot.subagents, viewed.childId);
  const child = getSubagent(snapshot.subagents, viewed.childId);
  // A Spawned subagent session's Pending interactions live on its own launch target; answering there clears the mirror.
  const childLaunchTarget =
    child === undefined ? viewed.selectedLaunchTarget : subagentLaunchTarget(child, viewed.selectedLaunchTarget);
  // Hook must run before the `child === undefined` early return (rules of hooks).
  const childSnapshot = useAtomValue(backendHarnessSnapshotAtom(childLaunchTarget));
  if (child === undefined) return null;
  const parentId = child.parentSessionId;
  const parent = getSubagent(snapshot.subagents, parentId);
  const status = subagentStatus(child);
  const running = status === 'running' || status === 'needs_input';
  const configOptions =
    child.kind === 'spawned'
      ? (childSnapshot.sessions[child.sessionId]?.configuration ?? EMPTY_CONFIGURATION)
      : EMPTY_CONFIGURATION;
  const { pendingElicitation, pendingPermission } = child;
  const respond = (reply: ElicitationReply) => {
    if (pendingElicitation === undefined) return;
    respondElicitation({
      displayed: pendingElicitation,
      launchTarget: childLaunchTarget,
      sessionId: child.sessionId,
      ...reply,
    }).catch(onClientError);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <nav aria-label="Subagent path" className="px-2 pt-2">
        <ol className="flex flex-wrap items-center gap-1 p-0">
          <li>
            <Button
              onClick={() => {
                setViewed(undefined);
              }}
              size="sm"
              variant="ghost"
            >
              {rootTitle}
            </Button>
          </li>
          {crumbs.map((crumb, index) => (
            <li className="flex items-center gap-1" key={crumb.sessionId}>
              <span aria-hidden className="text-muted-foreground">
                ›
              </span>
              {index === crumbs.length - 1 ? (
                <span aria-current="page" className="px-2 text-sm">
                  {crumb.name ?? SUBAGENT_FALLBACK_NAME}
                </span>
              ) : (
                <Button
                  onClick={() => {
                    setViewed({ ...viewed, childId: crumb.sessionId });
                  }}
                  size="sm"
                  variant="ghost"
                >
                  {crumb.name ?? SUBAGENT_FALLBACK_NAME}
                </Button>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <div className="flex items-center gap-2 p-2">
        <Button
          onClick={() => {
            setViewed(parent === undefined ? undefined : { ...viewed, childId: parentId });
          }}
          size="sm"
          variant="ghost"
        >
          ← {parent?.name ?? 'Back'}
        </Button>
        <SubagentStatusIndicator status={subagentStatus(child)} />
        <span className="font-semibold">{child.name ?? SUBAGENT_FALLBACK_NAME}</span>
        {running && canCancelSubagent(child) ? (
          <Button
            className="text-warning-foreground"
            disabled={cancelRequested}
            onClick={cancel}
            size="sm"
            variant="ghost"
          >
            Cancel
          </Button>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-1">
        <ul className={`p-0 ${chatWidthClass}`}>
          <SubagentTaskView task={child.task} />
          {subagentTranscriptItems(child).map(item => (
            <ChatItemView item={item} key={item.id} />
          ))}
          {pendingPermission === undefined ? null : (
            <li className="block px-4 py-2">
              <WaitingCount count={child.waitingPermissions?.length ?? 0} />
              <PendingPermissionCard
                agentTitle={child.name ?? SUBAGENT_FALLBACK_NAME}
                onSelect={optionId => {
                  respondPermission({
                    ...('id' in pendingPermission && typeof pendingPermission.id === 'string'
                      ? { displayed: { id: pendingPermission.id, request: pendingPermission.request } }
                      : {}),
                    launchTarget: childLaunchTarget,
                    optionId,
                    sessionId: child.sessionId,
                  }).catch(onClientError);
                }}
                request={pendingPermission.request}
              />
            </li>
          )}
        </ul>
      </div>
      {pendingElicitation === undefined ? null : (
        <div className={`max-h-[40%] overflow-y-auto px-2 py-1 ${chatWidthClass}`}>
          <WaitingCount count={child.waitingElicitations?.length ?? 0} />
          <PendingElicitationCard
            agentTitle={child.name ?? SUBAGENT_FALLBACK_NAME}
            key={pendingElicitation.id}
            onAccept={(content, summary) => {
              respond({ response: { action: 'accept', content }, summary });
            }}
            onCancel={() => {
              respond({ response: { action: 'cancel' } });
            }}
            onDecline={() => {
              respond({ response: { action: 'decline' } });
            }}
            request={pendingElicitation.request}
          />
        </div>
      )}
      <div className={chatWidthClass}>
        <SubagentDock
          configOptions={configOptions}
          launchTarget={childLaunchTarget}
          unavailableModelIds={configOptionIndexes[childLaunchTarget]?.unavailableModelIds}
        />
      </div>
    </div>
  );
};

/** Read-only full-pane view of one subagent child: header, transcript, approval card. No composer. */
export const SubagentView: FC<{ readonly onClientError: (error: unknown) => void }> = ({ onClientError }) => {
  const viewed = useAtomValue(viewedSubagentAtom);
  return viewed === undefined ? null : (
    <SubagentViewBody key={viewed.childId} onClientError={onClientError} viewed={viewed} />
  );
};
