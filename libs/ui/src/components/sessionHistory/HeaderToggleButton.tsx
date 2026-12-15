import type { LucideIcon } from 'lucide-react';
import type { FC } from 'react';

import { Toggle } from '#ui/toggle';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

/** Pressed/unpressed icon button for a Session History header: `label` names it, `tooltip` says what a press does now. */
export const HeaderToggleButton: FC<{
  readonly disabled?: boolean;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly onPressedChange: (pressed: boolean) => void;
  readonly pressed: boolean;
  readonly tooltip: string;
}> = ({ disabled = false, icon: Icon, label, onPressedChange, pressed, tooltip }) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Toggle
          aria-label={label}
          disabled={disabled}
          onPressedChange={onPressedChange}
          pressed={pressed}
          size="sm"
          variant="ghost"
        />
      }
    >
      <Icon aria-hidden />
    </TooltipTrigger>
    <TooltipContent>{tooltip}</TooltipContent>
  </Tooltip>
);
