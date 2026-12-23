import { HarnessMounts, HarnessPrerequisites, VscodeExtensionUpdateDialog } from '@lib/ui';
import { Outlet } from '@tanstack/react-router';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { FC } from 'react';

import { AppUpdateCheckMount } from './AppUpdateCheckMount.tsx';
import { DevProductionImportMount } from './DevProductionImportMount.tsx';

export const RootLayout: FC = () => {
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
