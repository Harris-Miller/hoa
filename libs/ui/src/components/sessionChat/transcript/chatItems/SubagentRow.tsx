import { useAtomSet, useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import type { FC, KeyboardEvent, ReactNode } from 'react';
import { memo, useRef } from 'react';

import {
  selectedSessionLaunchTargetAtom,
  selectedSubagentActivityAtom,
  selectedSubagentConfigurationAtom,
  selectedSubagentLaunchTargetAtom,
  selectedSubagentNameAtom,
  selectedSubagentRollUpAtom,
  selectedSubagentRootIdAtom,
  selectedSubagentStatusAtom,
  viewedSubagentAtom,
} from '../../../../atoms/backendState.atoms.ts';
import { SUBAGENT_FALLBACK_NAME } from '../../../../host/subagent.ts';
import { AgentLaunchTargetIcon } from '../../../AgentLaunchTargetIcon.tsx';
import { subagentModelEffortLabel } from './subagentModelEffort.ts';
import { SubagentStatusIndicator } from './SubagentStatusIndicator.tsx';

/** The latest-activity line, split out so an activity change re-renders only this. */
const SubagentActivity: FC<{ readonly childId: string }> = ({ childId }) => {
  const activity = useAtomValue(selectedSubagentActivityAtom(childId));
  return (
    <Typography color="text.secondary" noWrap variant="caption">
      {activity ?? ''}
    </Typography>
  );
};

/** One Subagent row (glossary): status, provider, name, Model/Effort and latest activity; click opens the Subagent view. */
export const SubagentRow: FC<{
  readonly action?: ReactNode;
  readonly childId: string;
}> = memo(({ action, childId }) => {
  const status = useAtomValue(selectedSubagentStatusAtom(childId));
  const name = useAtomValue(selectedSubagentNameAtom(childId));
  const launchTarget = useAtomValue(selectedSubagentLaunchTargetAtom(childId));
  const configuration = useAtomValue(selectedSubagentConfigurationAtom(childId));
  const rootSessionId = useAtomValue(selectedSubagentRootIdAtom(childId));
  const rollUp = useAtomValue(selectedSubagentRollUpAtom(childId));
  const sessionLaunchTarget = useAtomValue(selectedSessionLaunchTargetAtom);
  const setViewed = useAtomSet(viewedSubagentAtom);
  const actionRef = useRef<HTMLDivElement>(null);
  if (
    launchTarget === undefined ||
    sessionLaunchTarget === undefined ||
    rootSessionId === undefined ||
    status === undefined
  )
    return null;
  const modelEffort = configuration === undefined ? undefined : subagentModelEffortLabel(launchTarget, configuration);
  const showRunning = rollUp.running > 0;
  const open = () => {
    setViewed({ childId, launchTarget: sessionLaunchTarget, rootSessionId });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // Keys on the nested action (Cancel) belong to it.
    if (event.target instanceof Node && actionRef.current?.contains(event.target) === true) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  };
  return (
    <Box
      onClick={open}
      onKeyDown={onKeyDown}
      role="button"
      tabIndex={0}
      sx={{
        alignItems: 'center',
        bgcolor: 'action.hover',
        borderRadius: 1,
        cursor: 'pointer',
        display: 'flex',
        gap: 1,
        px: 1.5,
        py: 1,
      }}
    >
      <Box sx={{ display: 'flex', flex: 1, flexDirection: 'column', gap: 0.25, minWidth: 0 }}>
        <Box sx={{ alignItems: 'center', display: 'flex', gap: 1, minWidth: 0 }}>
          {/* A descendant that needs input wins over this child's own state. */}
          <Box sx={{ display: 'flex', flexShrink: 0 }}>
            <SubagentStatusIndicator status={status} />
          </Box>
          <Box sx={{ display: 'flex', flexShrink: 0 }}>
            <AgentLaunchTargetIcon launchTarget={launchTarget} size={14} />
          </Box>
          <Typography noWrap sx={{ fontWeight: 600, minWidth: 0 }} variant="body2">
            {name ?? SUBAGENT_FALLBACK_NAME}
          </Typography>
          {modelEffort === undefined ? null : (
            <Typography color="text.secondary" noWrap sx={{ minWidth: 0 }} variant="caption">
              {modelEffort}
            </Typography>
          )}
          {showRunning ? (
            <Typography color="text.secondary" noWrap sx={{ flexShrink: 0 }} variant="caption">
              {rollUp.running === 1 ? '1 subagent running' : `${rollUp.running} subagents running`}
            </Typography>
          ) : null}
        </Box>
        <SubagentActivity childId={childId} />
      </Box>
      {action === undefined ? null : (
        <Box
          onClick={event => {
            event.stopPropagation();
          }}
          ref={actionRef}
          sx={{ flexShrink: 0 }}
        >
          {action}
        </Box>
      )}
    </Box>
  );
});
SubagentRow.displayName = 'SubagentRow';
