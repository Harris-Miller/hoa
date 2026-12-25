/**
 * Boot order shared by Desktop and VS Code: check Host prerequisites, then connect to the Hub and wait for its
 * User settings snapshot. The Hosts hydrate their Project and Pin views after their Workspace is known.
 */
import type { FC, ReactNode } from 'react';

import { FdPrerequisiteGate } from './FdPrerequisiteGate.tsx';
import { HarnessCacheGate } from './HarnessCacheGate.tsx';
import { HubMount } from './HubMount.tsx';
import { NodePrerequisiteGate } from './NodePrerequisiteGate.tsx';
import { PersistUserSettingsToast } from './PersistUserSettingsToast.tsx';
import { ProviderBootstrapGate } from './ProviderBootstrapGate.tsx';
import { ProvidersStartupMount } from './providers/ProvidersStartupMount.tsx';
import { ProviderUpdateCheckMount } from './providers/ProviderUpdateCheckMount.tsx';
import { RecoveryBackupWarning } from './RecoveryBackupWarning.tsx';
import { UserSettingsMount } from './UserSettingsMount.tsx';

/** User settings, then the fd and Node prerequisite gates and Provider bootstrap; `children` render once all pass. */
export const HarnessPrerequisites: FC<{
  readonly children: ReactNode;
  readonly host: 'desktop' | 'vscode';
  /** The host's way to quit when a prerequisite cannot be met. */
  readonly onExit: () => void;
}> = ({ children, host, onExit }) => (
  <>
    <UserSettingsMount />
    <PersistUserSettingsToast />
    <FdPrerequisiteGate host={host} onExit={onExit}>
      <NodePrerequisiteGate>
        <HubMount />
        <ProviderBootstrapGate>{children}</ProviderBootstrapGate>
      </NodePrerequisiteGate>
    </FdPrerequisiteGate>
  </>
);

/** Mount window-side state and Provider controls once the Hub connection is ready. */
export const HarnessMounts: FC<{
  readonly children?: ReactNode;
}> = ({ children }) => (
  <HarnessCacheGate>
    <RecoveryBackupWarning />
    <ProvidersStartupMount />
    <ProviderUpdateCheckMount />
    {children}
  </HarnessCacheGate>
);
