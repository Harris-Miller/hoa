import type { FC } from 'react';

import { FocusableTooltipButton } from '../../FocusableTooltipButton.tsx';

/**
 * The small "+N directories" text button on the Composer strip; `disabledReason` disables it and says why. It stays
 * focusable (`aria-disabled`, click ignored) and is the tooltip trigger, so keyboard focus shows the reason too.
 */
export const DirectoriesCountButton: FC<{
  readonly disabledReason?: string;
  readonly label: string;
  readonly onClick: () => void;
}> = ({ disabledReason, label, onClick }) => (
  <FocusableTooltipButton
    className="text-muted-foreground ms-2 h-auto px-1 py-0 text-xs"
    {...(disabledReason === undefined ? {} : { description: disabledReason, tooltip: disabledReason })}
    disabled={disabledReason !== undefined}
    onClick={onClick}
    size="xs"
    variant="ghost"
  >
    {label}
  </FocusableTooltipButton>
);
