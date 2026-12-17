import { Layers, MessagesSquare, Settings } from 'lucide-react';

import { PageNavRail } from './PageNavRail.tsx';

const meta = { title: 'Layout/PageNavRail' };
export default meta;

const pages = (active: 'sessions' | 'workstreams' | 'settings') => ({
  bottom: [{ active: active === 'settings', icon: Settings, label: 'Settings', onSelect: () => undefined }],
  items: [
    { active: active === 'sessions', icon: MessagesSquare, label: 'Sessions Page', onSelect: () => undefined },
    { active: active === 'workstreams', icon: Layers, label: 'Workstreams Page', onSelect: () => undefined },
  ],
});

export const SessionsActive = () => (
  <div className="h-80">
    <PageNavRail {...pages('sessions')} />
  </div>
);

export const WorkstreamsActive = () => (
  <div className="h-80">
    <PageNavRail {...pages('workstreams')} />
  </div>
);

export const SettingsActiveWithFooter = () => (
  <div className="h-80">
    <PageNavRail {...pages('settings')} footer={<span className="text-xs text-muted-foreground">Footer</span>} />
  </div>
);
