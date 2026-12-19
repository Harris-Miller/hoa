import { useAtomValue } from '@effect/atom-react';
import { PageNavRail, workstreamsAvailableAtom } from '@lib/ui';
import { useNavigate } from '@tanstack/react-router';
import { Layers, MessagesSquare, Settings } from 'lucide-react';
import type { FC, ReactNode } from 'react';

import { UpdatesIndicatorHost } from './UpdatesIndicatorHost.tsx';

const PAGES = [
  { icon: MessagesSquare, label: 'Sessions Page', page: 'sessions', to: '/' },
  { icon: Layers, label: 'Workstreams Page', page: 'workstreams', to: '/workstreams' },
] as const;

export type Page = (typeof PAGES)[number]['page'] | 'settings';

/** Left page switcher (with the Settings gear at the bottom) beside the active page, including Settings; hidden unless Experimental: Workstreams is on or a Workstream owns a session with no Project. */
export const PagesShell: FC<{ readonly children: ReactNode; readonly page: Page }> = ({ children, page }) => {
  const available = useAtomValue(workstreamsAvailableAtom);
  const navigate = useNavigate();
  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {available ? (
        <PageNavRail
          bottom={[
            {
              active: page === 'settings',
              icon: Settings,
              label: 'Settings',
              onSelect: () => {
                navigate({ params: { category: 'general' }, to: '/settings/$category' }).catch(() => undefined);
              },
            },
          ]}
          footer={<UpdatesIndicatorHost />}
          items={PAGES.map(candidate => ({
            active: candidate.page === page,
            icon: candidate.icon,
            label: candidate.label,
            onSelect: () => {
              navigate({ to: candidate.to }).catch(() => undefined);
            },
          }))}
        />
      ) : null}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
};
