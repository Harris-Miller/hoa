import { Archive, GitFork, Trash2 } from 'lucide-react';

import { IconTooltipButton } from './IconTooltipButton.tsx';

const meta = { title: 'Components/IconTooltipButton' };
export default meta;

export const States = () => (
  <div className="flex gap-2">
    <IconTooltipButton icon={Archive} label="Archive" onClick={() => undefined} />
    <IconTooltipButton destructive icon={Trash2} label="Delete" onClick={() => undefined} />
    <IconTooltipButton
      disabled
      icon={GitFork}
      label="Fork"
      onClick={() => undefined}
      tooltip="Agent cannot fork sessions"
    />
  </div>
);
