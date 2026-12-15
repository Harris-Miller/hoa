import { useId } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

/**
 * The small "+N directories" text button on the Composer strip; `disabledReason` disables it and says why. It stays
 * focusable (`aria-disabled`, click ignored) and is the tooltip trigger, so keyboard focus shows the reason too.
 */
export const DirectoriesCountButton: FC<{
  readonly disabledReason?: string;
  readonly label: string;
  readonly onClick: () => void;
}> = ({ disabledReason, label, onClick }) => {
  const reasonId = useId();
  const disabled = disabledReason !== undefined;
  const button = (
    <Button
      aria-describedby={disabled ? reasonId : undefined}
      aria-disabled={disabled || undefined}
      className="text-muted-foreground ms-2 h-auto px-1 py-0 text-xs aria-disabled:pointer-events-auto aria-disabled:cursor-not-allowed"
      onClick={() => {
        if (!disabled) onClick();
      }}
      size="xs"
      variant="ghost"
    >
      {label}
    </Button>
  );
  if (!disabled) return button;
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <span className="sr-only" id={reasonId}>
        {disabledReason}
      </span>
      <TooltipContent>{disabledReason}</TooltipContent>
    </Tooltip>
  );
};
