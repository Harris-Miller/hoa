import type { ProviderView } from '@lib/orchestration/harness/providerView';

import { CommandSnippet, ProviderHelp, StatusDot } from './providerPresentation.tsx';

const meta = { title: 'Providers/ProviderUi' };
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

export const Snippet = () => <CommandSnippet command="npm install -g @anthropic-ai/claude-code" label="npm" />;

export const StatusDots = () => (
  <div className="flex gap-3">
    <StatusDot provider={provider()} />
    <StatusDot provider={provider({ enabled: false })} />
    <StatusDot provider={provider({ cli: { _tag: 'Missing' } })} />
    <StatusDot provider={provider({ auth: 'NotSignedIn' })} />
  </div>
);

export const HelpCliMissing = () => <ProviderHelp provider={provider({ cli: { _tag: 'Missing' } })} />;

export const HelpNotSignedIn = () => <ProviderHelp provider={provider({ auth: 'NotSignedIn' })} />;

export const HelpError = () => <ProviderHelp provider={provider({ harnessError: 'The agent exited unexpectedly.' })} />;

export const HelpDownloadFailed = () => (
  <ProviderHelp
    provider={provider({
      runtime: {
        active: undefined,
        cleanupFailures: [],
        documentError: undefined,
        downloaded: [],
        job: { _tag: 'Failed', detail: 'ECONNRESET: socket hang up', message: 'Download failed' },
        latest: { _tag: 'Idle' },
      },
    })}
  />
);
