import type { LucideIcon } from 'lucide-react';
import type { FC } from 'react';

import { FocusableTooltipButton } from './FocusableTooltipButton.tsx';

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
}> = ({ destructive = false, disabled = false, icon: Icon, label, onClick, side, tooltip = label }) => (
  <FocusableTooltipButton
    aria-label={label}
    {...(tooltip === label ? {} : { description: tooltip })}
    disabled={disabled}
    onClick={onClick}
    side={side}
    size="icon-sm"
    tooltip={tooltip}
    variant={destructive ? 'destructive' : 'ghost'}
  >
    <Icon aria-hidden />
  </FocusableTooltipButton>
);
