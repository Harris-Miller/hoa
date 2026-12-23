import { HarnessMounts, HarnessPrerequisites, VscodeExtensionUpdateDialog } from '@lib/ui';
import { createRootRoute, Outlet } from '@tanstack/react-router';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { FC } from 'react';

import { AppUpdateCheckMount } from '../components/AppUpdateCheckMount.tsx';
import { DevProductionImportMount } from '../components/DevProductionImportMount.tsx';

const RootComponent: FC = () => {
  return (
    <HarnessPrerequisites
      host="desktop"
      onExit={() => {
        getCurrentWindow()
          .close()
          .catch(() => undefined);
      }}
    >
      <HarnessMounts>
        <AppUpdateCheckMount />
        <DevProductionImportMount />
        <VscodeExtensionUpdateDialog />
        <Outlet />
      </HarnessMounts>
    </HarnessPrerequisites>
  );
};

export const Route = createRootRoute({
  component: RootComponent,
});
