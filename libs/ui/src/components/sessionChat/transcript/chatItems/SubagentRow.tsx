import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { SUBAGENT_FALLBACK_NAME } from '@lib/orchestration/harness/subagent';
import type { FC, ReactNode } from 'react';
import { memo } from 'react';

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
import { AgentLaunchTargetIcon } from '../../../AgentLaunchTargetIcon.tsx';
import { subagentModelEffortLabel } from './subagentModelEffort.ts';
import { SubagentRowView } from './SubagentRowView.tsx';

/** The latest-activity line, split out so an activity change re-renders only this. */
const SubagentActivity: FC<{ readonly childId: string }> = ({ childId }) => {
  const activity = useAtomValue(selectedSubagentActivityAtom(childId));
  return <span className="min-h-4 truncate text-xs text-muted-foreground">{activity ?? ''}</span>;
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
  const selectedLaunchTarget = useAtomValue(selectedSessionLaunchTargetAtom);
  const setViewed = useAtomSet(viewedSubagentAtom);
  if (
    launchTarget === undefined ||
    selectedLaunchTarget === undefined ||
    rootSessionId === undefined ||
    status === undefined
  ) {
    return null;
  }
  const modelEffort = configuration === undefined ? undefined : subagentModelEffortLabel(launchTarget, configuration);
  const open = () => {
    setViewed({ childId, selectedLaunchTarget, rootSessionId });
  };
  return (
    <SubagentRowView
      action={action}
      activity={<SubagentActivity childId={childId} />}
      icon={<AgentLaunchTargetIcon launchTarget={launchTarget} size={14} />}
      modelEffort={modelEffort}
      name={name ?? SUBAGENT_FALLBACK_NAME}
      onOpen={open}
      running={rollUp.running}
      status={status}
    />
  );
});
SubagentRow.displayName = 'SubagentRow';
