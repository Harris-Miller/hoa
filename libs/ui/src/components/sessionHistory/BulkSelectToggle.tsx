import { ListChecks } from 'lucide-react';
import type { FC } from 'react';

import { HeaderToggleButton } from './HeaderToggleButton.tsx';

/** Session History header toggle for Bulk select. */
export const BulkSelectToggle: FC<{
  readonly active: boolean;
  readonly disabled?: boolean;
  readonly onToggle: () => void;
}> = ({ active, disabled = false, onToggle }) => (
  <HeaderToggleButton
    disabled={disabled}
    icon={ListChecks}
    label="Select sessions"
    onPressedChange={onToggle}
    pressed={active}
    tooltip={active ? 'Exit selection' : 'Select sessions'}
  />
);
