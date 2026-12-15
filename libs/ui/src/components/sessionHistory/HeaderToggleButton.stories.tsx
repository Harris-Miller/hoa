import { ListChecks } from 'lucide-react';

import { HeaderToggleButton } from './HeaderToggleButton.tsx';

const meta = { title: 'Session History/HeaderToggleButton' };
export default meta;

export const States = () => (
  <div className="flex gap-2">
    <HeaderToggleButton
      icon={ListChecks}
      label="Select sessions"
      onPressedChange={() => undefined}
      pressed={false}
      tooltip="Select sessions"
    />
    <HeaderToggleButton
      icon={ListChecks}
      label="Select sessions"
      onPressedChange={() => undefined}
      pressed
      tooltip="Exit selection"
    />
    <HeaderToggleButton
      disabled
      icon={ListChecks}
      label="Select sessions"
      onPressedChange={() => undefined}
      pressed={false}
      tooltip="Select sessions"
    />
  </div>
);
