import { useAtomValue } from '@effect/atom-react';
import { isSettingsCategoryId, SettingsShell, workstreamsAvailableAtom } from '@lib/ui';
import type { SettingsCategoryId } from '@lib/ui';
import { Outlet, useMatch, useNavigate } from '@tanstack/react-router';

import { PagesShell } from './PagesShell.tsx';
import { AppTitle } from './sessionsLeftPanel/AppTitle.tsx';
import { PageTitle } from './sessionsLeftPanel/PageTitle.tsx';

export const SettingsPage = () => {
  const navigate = useNavigate();
  const workstreamsAvailable = useAtomValue(workstreamsAvailableAtom);
  const match = useMatch({ from: '/settings/$category', shouldThrow: false });
  const category = match?.params.category;
  return (
    <PagesShell page="settings">
      <div className="h-screen overflow-hidden">
        <SettingsShell
          appTitle={<AppTitle />}
          pageTitle={<PageTitle>Settings</PageTitle>}
          category={isSettingsCategoryId(category ?? '') ? (category as SettingsCategoryId) : 'general'}
          // The page switcher (Workstreams on) is the way back; without it the Back button stays.
          onBack={
            workstreamsAvailable
              ? undefined
              : () => {
                  navigate({ to: '/' }).catch(() => undefined);
                }
          }
          onSelectCategory={selectedCategory => {
            navigate({ to: '/settings/$category', params: { category: selectedCategory } }).catch(() => undefined);
          }}
        >
          <Outlet />
        </SettingsShell>
      </div>
    </PagesShell>
  );
};
