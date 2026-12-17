import type { LucideIcon } from 'lucide-react';
import { useId } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

/**
 * Small icon-only button whose `label` is its aria-label and, unless `tooltip` says more, its tooltip. A disabled
 * button stays focusable (`aria-disabled`, click ignored) and is itself the tooltip trigger, so the reason shows on
 * hover and keyboard focus; `tooltip` is also its accessible description.
 */
export const IconTooltipButton: FC<{
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly onClick: () => void;
  readonly side?: 'bottom' | 'left' | 'right' | 'top';
  readonly tooltip?: string;
}> = ({ destructive = false, disabled = false, icon: Icon, label, onClick, side, tooltip = label }) => {
  const descriptionId = useId();

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-describedby={tooltip === label ? undefined : descriptionId}
            aria-disabled={disabled || undefined}
            aria-label={label}
            className="aria-disabled:pointer-events-auto aria-disabled:cursor-not-allowed"
            onClick={() => {
              if (!disabled) onClick();
            }}
            size="icon-sm"
            variant={destructive ? 'destructive' : 'ghost'}
          />
        }
      >
        <Icon aria-hidden />
      </TooltipTrigger>
      {tooltip === label ? null : (
        <span className="sr-only" id={descriptionId}>
          {tooltip}
        </span>
      )}
      <TooltipContent side={side}>{tooltip}</TooltipContent>
    </Tooltip>
  );
};
