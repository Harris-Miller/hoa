import type { LucideIcon } from 'lucide-react';
import { useId } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

/**
 * Small icon-only button whose `label` is its aria-label and, unless `tooltip` says more, its tooltip. The tooltip hangs
 * on a wrapper so it still shows while the button is disabled; `tooltip` is also the button's accessible description,
 * so a disabled button's reason reaches assistive tech without hover.
 */
export const IconTooltipButton: FC<{
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly onClick: () => void;
  readonly tooltip?: string;
}> = ({ destructive = false, disabled = false, icon: Icon, label, onClick, tooltip = label }) => {
  const descriptionId = useId();

  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>
        <Button
          aria-describedby={tooltip === label ? undefined : descriptionId}
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          size="icon-sm"
          variant={destructive ? 'destructive' : 'ghost'}
        >
          <Icon aria-hidden />
        </Button>
        {tooltip === label ? null : (
          <span className="sr-only" id={descriptionId}>
            {tooltip}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
};
