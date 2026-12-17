import { PanelHeader, ToggleDeveloperPanelButton } from '@lib/ui';
import { PanelRightClose } from 'lucide-react';
import type { FC } from 'react';

export const RIGHT_PANEL_WIDTH = 380;

/** Flip to `true` when the first Story lands content in the right panel; until then it (and its open button) stay unrendered. */
export const RIGHT_PANEL_ENABLED = false;

/** Empty right-pane placeholder; content TBD. */
export const RightPanelPlaceholder: FC<{
  readonly onClose: () => void;
}> = ({ onClose }) => (
  <div className="box-border flex h-full min-h-0 flex-col bg-card">
    <PanelHeader
      beforeClose={<ToggleDeveloperPanelButton />}
      closeAriaLabel="Close session state panel"
      closeIcon={PanelRightClose}
      onClose={onClose}
      title="Panel"
    />
  </div>
);
