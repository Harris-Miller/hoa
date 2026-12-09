import { IconTooltipButton } from '@lib/ui';
import { PanelLeftOpen } from 'lucide-react';
import type { FC } from 'react';

import { usePagesLayout } from './PagesLayoutContext.ts';

/** Opens the shared left panel; renders nothing while it is open. */
export const OpenLeftPanelButton: FC = () => {
  const { leftPanelOpen, openLeftPanel } = usePagesLayout();
  return leftPanelOpen ? null : (
    <IconTooltipButton icon={PanelLeftOpen} label="Open left panel" onClick={openLeftPanel} />
  );
};
