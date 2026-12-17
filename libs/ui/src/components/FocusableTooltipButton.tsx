import { useId } from 'react';
import type { ComponentProps, FC } from 'react';

import { Button } from '#ui/button';
import { cn } from '#ui/hoa/cn';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

/**
 * A `Button` that can be disabled yet stay keyboard-focusable: `disabled` sets `aria-disabled` and ignores the click, so
 * the button is still the tooltip trigger and a reason shows on hover and keyboard focus. `tooltip` is the hover/focus
 * text (no tooltip when absent); `description` is also its accessible description.
 */
export const FocusableTooltipButton: FC<
  Omit<ComponentProps<typeof Button>, 'disabled' | 'onClick'> & {
    readonly description?: string;
    readonly disabled?: boolean;
    readonly onClick: () => void;
    readonly side?: ComponentProps<typeof TooltipContent>['side'];
    readonly tooltip?: string;
  }
> = ({ className, description, disabled = false, onClick, side, tooltip, ...rest }) => {
  const descriptionId = useId();
  const button = (
    <Button
      aria-describedby={description === undefined ? undefined : descriptionId}
      aria-disabled={disabled || undefined}
      className={cn('aria-disabled:pointer-events-auto aria-disabled:cursor-not-allowed', className)}
      onClick={() => {
        if (!disabled) onClick();
      }}
      {...rest}
    />
  );
  if (tooltip === undefined) return button;
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      {description === undefined ? null : (
        <span className="sr-only" id={descriptionId}>
          {description}
        </span>
      )}
      <TooltipContent side={side}>{tooltip}</TooltipContent>
    </Tooltip>
  );
};
