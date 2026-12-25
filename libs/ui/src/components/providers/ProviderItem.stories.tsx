import type { ProviderView } from '@lib/orchestration/harness/providerView';

import { ProviderItem } from './ProviderItem.tsx';

const meta = { title: 'Providers/ProviderItem' };
export default meta;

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

export const States = () => (
  <div className="flex w-60 flex-col gap-4">
    <ProviderItem provider={provider()} />
    <ProviderItem provider={provider({ id: 'codex-acp', enabled: false })} />
    <ProviderItem provider={provider({ id: 'codex-acp', cli: { _tag: 'Missing' } })} />
    <ProviderItem provider={provider({ auth: 'NotSignedIn' })} />
  </div>
);
