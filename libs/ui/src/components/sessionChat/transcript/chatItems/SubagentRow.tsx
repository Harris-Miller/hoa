import { useAtomSet, useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import type { FC, KeyboardEvent, ReactNode } from 'react';
import { useRef } from 'react';

import {
  selectedSessionLaunchTargetAtom,
  selectedSubagentAtom,
  selectedSubagentConfigurationAtom,
  selectedSubagentRollUpAtom,
  selectedSubagentRootIdAtom,
  viewedSubagentAtom,
} from '../../../../atoms/backendState.atoms.ts';
import { AgentLaunchTargetIcon } from '../../../AgentLaunchTargetIcon.tsx';
import { subagentRowFields } from './subagentRowFields.ts';
import { SubagentStatusIndicator } from './SubagentStatusIndicator.tsx';

/** One Subagent row (glossary): status, provider, name, Model/Effort and latest activity; click opens the Subagent view. */
export const SubagentRow: FC<{
  readonly action?: ReactNode;
  readonly childId: string;
}> = ({ action, childId }) => {
  const child = useAtomValue(selectedSubagentAtom(childId));
  const launchTarget = useAtomValue(selectedSessionLaunchTargetAtom);
  const configuration = useAtomValue(selectedSubagentConfigurationAtom(childId));
  const rootSessionId = useAtomValue(selectedSubagentRootIdAtom(childId));
  const rollUp = useAtomValue(selectedSubagentRollUpAtom(childId));
  const setViewed = useAtomSet(viewedSubagentAtom);
  const actionRef = useRef<HTMLDivElement>(null);
  if (launchTarget === undefined || rootSessionId === undefined || child === undefined) return null;
  const fields = subagentRowFields(child, launchTarget, configuration);
  const showRunning = rollUp.running > 0;
  const open = () => {
    setViewed({ childId: child.sessionId, launchTarget, rootSessionId });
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
            <SubagentStatusIndicator child={child} needsInput={rollUp.needsInput} />
          </Box>
          <Box sx={{ display: 'flex', flexShrink: 0 }}>
            <AgentLaunchTargetIcon launchTarget={fields.launchTarget} size={14} />
          </Box>
          <Typography noWrap sx={{ fontWeight: 600, minWidth: 0 }} variant="body2">
            {fields.name}
          </Typography>
          {fields.modelEffort === undefined ? null : (
            <Typography color="text.secondary" noWrap sx={{ minWidth: 0 }} variant="caption">
              {fields.modelEffort}
            </Typography>
          )}
          {showRunning ? (
            <Typography color="text.secondary" noWrap sx={{ flexShrink: 0 }} variant="caption">
              {rollUp.running === 1 ? '1 subagent running' : `${rollUp.running} subagents running`}
            </Typography>
          ) : null}
        </Box>
        <Typography color="text.secondary" noWrap variant="caption">
          {fields.activity ?? ''}
        </Typography>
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
};
