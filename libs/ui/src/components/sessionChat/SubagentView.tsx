import { useAtomSet, useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import Breadcrumbs from '@mui/material/Breadcrumbs';
import Button from '@mui/material/Button';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Typography from '@mui/material/Typography';
import type { FC } from 'react';

import {
  backendHarnessSnapshotAtom,
  configOptionIndexByLaunchTargetAtom,
  viewedSubagentAtom,
} from '../../atoms/backendState.atoms.ts';
import { respondElicitationAtomFn, respondPermissionAtomFn } from '../../atoms/boundHarnessAtoms.ts';
import type { ElicitationReply } from '../../atoms/chat.atoms.ts';
import { sessionHeaderAtom } from '../../atoms/sessionHeader.atoms.ts';
import type { SessionConfiguration } from '../../host/acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from '../../host/agentLaunchTarget.ts';
import {
  canCancelSubagent,
  getSubagent,
  SUBAGENT_FALLBACK_NAME,
  subagentAncestry,
  subagentLaunchTarget,
  subagentStatus,
  subagentTranscriptItems,
} from '../../host/subagent.ts';
import { useChatWidthSx } from './chatWidth.ts';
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
  const chatWidthSx = useChatWidthSx();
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
  const respond = (reply: ElicitationReply) => {
    respondElicitation({ launchTarget: childLaunchTarget, sessionId: child.sessionId, ...reply }).catch(onClientError);
  };
  return (
    <Box sx={{ display: 'flex', flex: 1, flexDirection: 'column', minHeight: 0 }}>
      <Breadcrumbs aria-label="Subagent path" separator="›" sx={{ px: 1, pt: 1 }}>
        <Button
          onClick={() => {
            setViewed(undefined);
          }}
          size="small"
          sx={{ minWidth: 0, textTransform: 'none' }}
        >
          {rootTitle}
        </Button>
        {crumbs.map((crumb, index) =>
          index === crumbs.length - 1 ? (
            <Typography aria-current="page" key={crumb.sessionId} variant="body2">
              {crumb.name ?? SUBAGENT_FALLBACK_NAME}
            </Typography>
          ) : (
            <Button
              key={crumb.sessionId}
              onClick={() => {
                setViewed({ ...viewed, childId: crumb.sessionId });
              }}
              size="small"
              sx={{ minWidth: 0, textTransform: 'none' }}
            >
              {crumb.name ?? SUBAGENT_FALLBACK_NAME}
            </Button>
          ),
        )}
      </Breadcrumbs>
      <Box sx={{ alignItems: 'center', display: 'flex', gap: 1, p: 1 }}>
        <Button
          onClick={() => {
            setViewed(parent === undefined ? undefined : { ...viewed, childId: parentId });
          }}
          size="small"
        >
          ← {parent?.name ?? 'Back'}
        </Button>
        <SubagentStatusIndicator status={subagentStatus(child)} />
        <Typography sx={{ fontWeight: 600 }}>{child.name ?? SUBAGENT_FALLBACK_NAME}</Typography>
        {running && canCancelSubagent(child) ? (
          <Button color="warning" disabled={cancelRequested} onClick={cancel} size="small">
            Cancel
          </Button>
        ) : null}
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', p: 0.5 }}>
        <List dense disablePadding sx={chatWidthSx}>
          <SubagentTaskView task={child.task} />
          {subagentTranscriptItems(child).map(item => (
            <ChatItemView item={item} key={item.id} />
          ))}
          {child.pendingPermission === undefined ? null : (
            <ListItem sx={{ display: 'block' }}>
              <WaitingCount count={child.waitingPermissions?.length ?? 0} />
              <PendingPermissionCard
                agentTitle={child.name ?? SUBAGENT_FALLBACK_NAME}
                onSelect={optionId => {
                  respondPermission({
                    launchTarget: childLaunchTarget,
                    optionId,
                    sessionId: child.sessionId,
                  }).catch(onClientError);
                }}
                request={child.pendingPermission.request}
              />
            </ListItem>
          )}
        </List>
      </Box>
      {child.pendingElicitation === undefined ? null : (
        <Box sx={{ ...chatWidthSx, maxHeight: '40%', overflowY: 'auto', px: 1, py: 0.5 }}>
          <WaitingCount count={child.waitingElicitations?.length ?? 0} />
          <PendingElicitationCard
            agentTitle={child.name ?? SUBAGENT_FALLBACK_NAME}
            key={child.pendingElicitation.id}
            onAccept={(content, summary) => {
              respond({ response: { action: 'accept', content }, summary });
            }}
            onCancel={() => {
              respond({ response: { action: 'cancel' } });
            }}
            onDecline={() => {
              respond({ response: { action: 'decline' } });
            }}
            request={child.pendingElicitation.request}
          />
        </Box>
      )}
      <Box sx={chatWidthSx}>
        <SubagentDock
          configOptions={configOptions}
          launchTarget={childLaunchTarget}
          unavailableModelIds={configOptionIndexes[childLaunchTarget]?.unavailableModelIds}
        />
      </Box>
    </Box>
  );
};

/** Read-only full-pane view of one subagent child: header, transcript, approval card. No composer. */
export const SubagentView: FC<{ readonly onClientError: (error: unknown) => void }> = ({ onClientError }) => {
  const viewed = useAtomValue(viewedSubagentAtom);
  return viewed === undefined ? null : (
    <SubagentViewBody key={viewed.childId} onClientError={onClientError} viewed={viewed} />
  );
};
