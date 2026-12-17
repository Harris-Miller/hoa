import { PanelLeftClose } from 'lucide-react';

import { PanelHeader } from './PanelHeader.tsx';

const meta = { title: 'Layout/PanelHeader' };
export default meta;

const base = { closeAriaLabel: 'Close panel', closeIcon: PanelLeftClose, onClose: () => undefined };

export const StringTitle = () => <PanelHeader {...base} title="Developer" />;

export const NodeTitleWithExtras = () => (
  <PanelHeader
    {...base}
    beforeClose={<span className="text-xs text-muted-foreground">Extra</span>}
    title={<span className="font-semibold">HOA</span>}
    titleEnd={<span className="text-xs text-muted-foreground">beta</span>}
  />
);
