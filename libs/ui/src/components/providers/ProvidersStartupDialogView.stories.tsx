import type { ProviderView } from '@lib/orchestration/harness/providerView';

import { ProviderItem } from './ProviderItem.tsx';
import { ProvidersStartupDialogView } from './ProvidersStartupDialogView.tsx';

const meta = { title: 'Providers/ProvidersStartupDialogView' };
export default meta;

const noop = () => undefined;
const provider = (overrides: Partial<ProviderView> = {}): ProviderView => ({
  auth: 'SignedIn',
  cli: { _tag: 'Found', path: '/usr/local/bin/claude' },
  enabled: true,
  harnessError: undefined,
  id: 'claude-agent-acp',
  liveSessions: 0,
  runtime: undefined,
  ...overrides,
});

const rows = (
  <>
    <div className="px-4 py-3">
      <ProviderItem provider={provider()} />
    </div>
    <div className="px-4 py-3">
      <ProviderItem provider={provider({ cli: { _tag: 'Missing' }, enabled: false, id: 'codex-acp' })} />
    </div>
  </>
);

export const Default = () => (
  <ProvidersStartupDialogView onContinue={noop} onShowOnStartupChange={noop} showOnStartup>
    {rows}
  </ProvidersStartupDialogView>
);
export const DontShowAgain = () => (
  <ProvidersStartupDialogView onContinue={noop} onShowOnStartupChange={noop} showOnStartup={false}>
    {rows}
  </ProvidersStartupDialogView>
);
