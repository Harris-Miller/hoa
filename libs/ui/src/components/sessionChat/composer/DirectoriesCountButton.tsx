import { useId } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

/** The small "+N directories" text button on the Composer strip; `disabledReason` disables it and says why. */
export const DirectoriesCountButton: FC<{
  readonly disabledReason?: string;
  readonly label: string;
  readonly onClick: () => void;
}> = ({ disabledReason, label, onClick }) => {
  const reasonId = useId();
  const button = (
    <Button
      aria-describedby={disabledReason === undefined ? undefined : reasonId}
      className="text-muted-foreground ms-2 h-auto px-1 py-0 text-xs"
      disabled={disabledReason !== undefined}
      onClick={onClick}
      size="xs"
      variant="ghost"
    >
      {label}
    </Button>
  );
  if (disabledReason === undefined) return button;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>
        {button}
        <span className="sr-only" id={reasonId}>
          {disabledReason}
        </span>
      </TooltipTrigger>
      <TooltipContent>{disabledReason}</TooltipContent>
    </Tooltip>
  );
};
