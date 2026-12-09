/**
 * Boot order shared by the desktop app and the VS Code webview: user settings load outside the gates that depend on
 * them; prerequisite gates (fd, Node; on desktop the Bundled Node startup check) and Provider bootstrap come next; the host may add its own step (VS Code
 * boots Workspace folders); then caches hydrate and the long-running Harness workers mount. Skipping a step is a silent
 * bug, so hosts compose these two instead of the parts.
 */
import type { FC, ReactNode } from 'react';

import { AcpBackendsMount } from './AcpBackendsMount.tsx';
import { FdPrerequisiteGate } from './FdPrerequisiteGate.tsx';
import { HarnessCacheGate } from './HarnessCacheGate.tsx';
import { HubMount } from './HubMount.tsx';
import { IdleSweepMount } from './IdleSweepMount.tsx';
import { KeepAwakeMount } from './KeepAwakeMount.tsx';
import { NodePrerequisiteGate } from './NodePrerequisiteGate.tsx';
import { PersistUserSettingsToast } from './PersistUserSettingsToast.tsx';
import { ProviderBootstrapGate } from './ProviderBootstrapGate.tsx';
import { ProvidersStartupMount } from './providers/ProvidersStartupMount.tsx';
import { ProviderUpdateCheckMount } from './providers/ProviderUpdateCheckMount.tsx';
import { RecoveryBackupWarning } from './RecoveryBackupWarning.tsx';
import { TrackedConflictsToast } from './TrackedConflictsToast.tsx';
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
      <NodePrerequisiteGate host={host} onExit={onExit}>
        <ProviderBootstrapGate>{children}</ProviderBootstrapGate>
      </NodePrerequisiteGate>
    </FdPrerequisiteGate>
  </>
);

/** Hydrate the Harness caches, then mount the Backend harnesses and their companions; `children` render once hydrated. */
export const HarnessMounts: FC<{
  readonly children?: ReactNode;
}> = ({ children }) => (
  <HarnessCacheGate>
    {/* Before the backends: it marks the hub `connecting` first, so their first session RPCs wait for it. */}
    <HubMount />
    <TrackedConflictsToast />
    <RecoveryBackupWarning />
    <AcpBackendsMount />
    <KeepAwakeMount />
    <IdleSweepMount />
    <ProvidersStartupMount />
    <ProviderUpdateCheckMount />
    {children}
  </HarnessCacheGate>
);
