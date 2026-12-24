import type { SessionUsage } from '@lib/orchestration/harness/sessionUsage';
import type { FC } from 'react';

import { Progress } from '#ui/progress';

import { formatUsageCost, usageLevel, usagePercent } from './usageMetrics.ts';
import { USAGE_BAR_INDICATOR_CLASS } from './usageTone.ts';

export const UsageCard: FC<{ readonly usage: SessionUsage }> = ({ usage }) => {
  const percent = usagePercent(usage);
  const remaining = Math.max(0, usage.size - usage.used);

  return (
    <div className="flex flex-col gap-2 p-1">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold">Context</span>
        <span>{percent.toFixed(1)}%</span>
      </div>
      <Progress
        aria-label="Context window usage"
        aria-valuetext={`${usage.used.toLocaleString()} of ${usage.size.toLocaleString()} tokens`}
        indicatorClassName={USAGE_BAR_INDICATOR_CLASS[usageLevel(percent)]}
        max={usage.size}
        min={0}
        value={usage.used}
      />
      <span className="text-muted-foreground text-xs">
        {`${usage.used.toLocaleString()} used · ${remaining.toLocaleString()} remaining · ${usage.size.toLocaleString()} window`}
      </span>
      {usage.cost !== undefined ? (
        <span className="text-sm">
          Cost: <strong>{formatUsageCost(usage.cost)}</strong>
        </span>
      ) : null}
    </div>
  );
};
