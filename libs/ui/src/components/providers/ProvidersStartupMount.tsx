/**
 * Startup Providers modal (compact matrix). Shown on every launch while "Show Providers on startup" is on, after
 * the Node prerequisite and settings barriers. Closing it never unmounts providers.
 */
import { useAtom } from '@effect/atom-react';
import { overallStatus, STATUS_META } from '@lib/orchestration/harness/providerView';
import { useState } from 'react';
import type { FC } from 'react';

import { showProvidersOnStartupAtom } from '../../atoms/boundHarnessAtoms.ts';
import { ProviderItem } from './ProviderItem.tsx';
import { ProviderHelp } from './providerPresentation.tsx';
import { ProvidersStartupDialogView } from './ProvidersStartupDialogView.tsx';
import { ProviderEnabledSwitch, ProviderPrimaryAction } from './providerUi.tsx';
import { useProviderControls } from './useProviderControls.tsx';
import { VscodeExtensionRow } from './VscodeExtensionRow.tsx';

export const ProvidersStartupMount: FC = () => {
  const { dialog, providers, request } = useProviderControls();
  const [showOnStartup, setShowOnStartup] = useAtom(showProvidersOnStartupAtom);
  // Settings are loaded before this mounts (ProviderBootstrapGate), so the initial value is the stored preference.
  // Decided once per launch; "Don't show me again" flips the stored value only.
  const [open, setOpen] = useState(showOnStartup);

  if (!open) {
    return null;
  }
  return (
    <>
      <ProvidersStartupDialogView
        onContinue={() => {
          setOpen(false);
        }}
        onShowOnStartupChange={setShowOnStartup}
        showOnStartup={showOnStartup}
      >
        {providers.map(provider => (
          <div className="px-4 py-3" key={provider.id}>
            <div className="flex items-center justify-between gap-4">
              <ProviderItem provider={provider} />
              <div className="flex shrink-0 items-center gap-2">
                <ProviderPrimaryAction provider={provider} request={request} />
                <ProviderEnabledSwitch provider={provider} request={request} />
              </div>
            </div>
            {STATUS_META[overallStatus(provider)].startupHelp ? (
              <div className="mt-2.5 pl-9">
                <ProviderHelp dense provider={provider} />
              </div>
            ) : null}
          </div>
        ))}
        <VscodeExtensionRow topBorder={false} />
      </ProvidersStartupDialogView>
      {dialog}
    </>
  );
};
