import { buildTarget } from '@lib/context-services';
import type { SessionSnapshot } from '@lib/ui';
import { DeveloperPanelShell } from '@lib/ui/developer-panel';
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools';
import type { FC } from 'react';

const DeveloperPanel: FC<{
  readonly onClose: () => void;
  readonly onCopyError: (error: unknown) => void;
  readonly session?: SessionSnapshot;
}> = ({ onClose, onCopyError, session }) => (
  <DeveloperPanelShell
    canImportFromDev={buildTarget === 'prod'}
    extraTabs={[
      {
        content: (
          <TanStackRouterDevtoolsPanel style={{ height: '100%', maxHeight: '100%', overflow: 'auto', width: '100%' }} />
        ),
        id: 'tanstack-router',
        label: 'TanStack Router',
      },
    ]}
    onClose={onClose}
    onCopyError={onCopyError}
    session={session}
  />
);

export default DeveloperPanel;
