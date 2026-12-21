import { UpdatesIndicatorView } from './UpdatesIndicatorView.tsx';
import type { UpdateRowView } from './UpdatesIndicatorView.tsx';

const meta = { title: 'Updates/UpdatesIndicatorView' };
export default meta;

const noop = () => undefined;
const base = {
  checking: false,
  count: 0,
  failedProviderLabels: [],
  onCheck: noop,
  onOpenProviders: noop,
  rows: [] as readonly UpdateRowView[],
  tooltip: 'Up to date',
  warn: false,
};
const provider: UpdateRowView = {
  action: { label: 'Download v1.1.0', onClick: noop, primary: false },
  busyLabel: undefined,
  error: undefined,
  key: 'claude-agent-acp',
  launchTarget: 'claude-agent-acp',
  title: 'Claude',
  versionText: 'v1.0.0 → v1.1.0',
};
const app: UpdateRowView = {
  action: { label: 'Restart', onClick: noop, primary: true },
  busyLabel: undefined,
  error: undefined,
  key: 'app',
  launchTarget: undefined,
  title: 'HOA (app)',
  versionText: 'v2.0.0',
};

const Frame = ({ children }: { readonly children: React.ReactNode }) => <div className="p-4">{children}</div>;

export const UpToDate = () => (
  <Frame>
    <UpdatesIndicatorView {...base} />
  </Frame>
);
export const UpdatesAvailable = () => (
  <Frame>
    <UpdatesIndicatorView {...base} count={2} rows={[app, provider]} tooltip="2 updates available" />
  </Frame>
);
export const Busy = () => (
  <Frame>
    <UpdatesIndicatorView
      {...base}
      checking
      count={1}
      rows={[{ ...app, action: undefined, busyLabel: 'Downloading v2.0.0…' }]}
      tooltip="1 update available"
    />
  </Frame>
);
export const Failed = () => (
  <Frame>
    <UpdatesIndicatorView
      {...base}
      failedProviderLabels={['Codex']}
      rows={[{ ...app, action: { label: 'Retry', onClick: noop, primary: false }, error: 'Update failed: disk full' }]}
      tooltip="Update failed"
      warn
    />
  </Frame>
);
