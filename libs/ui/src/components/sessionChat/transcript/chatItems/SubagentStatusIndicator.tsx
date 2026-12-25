import type { SubagentStatus } from '@lib/orchestration/harness/subagent';
import { CircleCheck, CircleHelp, CircleX, TriangleAlert } from 'lucide-react';
import type { FC, ReactNode } from 'react';
import { memo } from 'react';

import { Spinner } from '#ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

const TOOLTIPS: Record<SubagentStatus, string> = {
  cancelled: 'Cancelled',
  failed: 'Failed',
  finished: 'Finished',
  needs_input: 'Needs input',
  running: 'Running',
  unknown: 'Unknown',
};

const ICONS: Record<Exclude<SubagentStatus, 'needs_input'>, ReactNode> = {
  cancelled: <CircleX aria-hidden className="size-4 text-muted-foreground" />,
  failed: <CircleX aria-hidden className="size-4 text-destructive" />,
  finished: <CircleCheck aria-hidden className="size-4 text-success" />,
  running: <Spinner aria-label="Running" className="size-4 text-muted-foreground" />,
  unknown: <CircleHelp aria-hidden className="size-4 text-muted-foreground" />,
};

/** Icon-only status (spinner, check, X) shown left of a subagent's title; only "needs input" is a pill. */
export const SubagentStatusIndicator: FC<{ readonly status: SubagentStatus }> = memo(({ status }) => {
  if (status === 'needs_input') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-warning/40 px-2 py-0.5 text-xs text-warning">
        <TriangleAlert aria-hidden className="size-3" />
        Needs input
      </span>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          status === 'running' ? (
            <span className="inline-flex items-center">{ICONS[status]}</span>
          ) : (
            <span aria-label={TOOLTIPS[status]} className="inline-flex items-center" role="img">
              {ICONS[status]}
            </span>
          )
        }
      />
      <TooltipContent>{TOOLTIPS[status]}</TooltipContent>
    </Tooltip>
  );
});
SubagentStatusIndicator.displayName = 'SubagentStatusIndicator';
