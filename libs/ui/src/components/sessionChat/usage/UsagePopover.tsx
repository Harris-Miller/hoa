import type { SessionUsage } from '@lib/orchestration/harness/sessionUsage';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '#ui/popover';

import { UsageCard } from './UsageCard.tsx';
import { usageLevel, usagePercent } from './usageMetrics.ts';
import { USAGE_RING_CLASS } from './usageTone.ts';

const RADIUS = 8;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export const UsagePopover: FC<{ readonly usage?: SessionUsage }> = ({ usage }) => {
  if (usage === undefined) {
    return null;
  }

  const percent = usagePercent(usage);
  const filled = (Math.min(100, Math.max(0, percent)) / 100) * CIRCUMFERENCE;

  return (
    <Popover>
      <PopoverTrigger render={<Button aria-label="Session usage" size="icon-sm" variant="ghost" />}>
        <svg aria-hidden className="size-[18px] -rotate-90" viewBox="0 0 20 20">
          <circle className="stroke-muted" cx="10" cy="10" fill="none" r={RADIUS} strokeWidth="2.5" />
          <circle
            className={USAGE_RING_CLASS[usageLevel(percent)]}
            cx="10"
            cy="10"
            fill="none"
            r={RADIUS}
            strokeDasharray={`${filled} ${CIRCUMFERENCE}`}
            strokeLinecap="round"
            strokeWidth="2.5"
          />
        </svg>
      </PopoverTrigger>
      <PopoverContent className="w-64" side="top">
        <UsageCard usage={usage} />
      </PopoverContent>
    </Popover>
  );
};
