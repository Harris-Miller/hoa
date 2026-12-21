import { FdRequiredDialogView, HubUnavailableDialogView, NodeRequiredDialogView } from './gateDialogViews.tsx';

const meta = { title: 'Startup/Gate dialogs' };
export default meta;

const noop = () => undefined;

export const NodeMissing = () => (
  <NodeRequiredDialogView
    onDownload={noop}
    onRetry={noop}
    openError={undefined}
    result={{ node: { _tag: 'TooOld', version: 'v20.1.0' }, npm: { _tag: 'Missing' } }}
  />
);

export const NodeOpenLinkFailed = () => (
  <NodeRequiredDialogView
    onDownload={noop}
    onRetry={noop}
    openError="Could not open the download page."
    result={{ node: { _tag: 'TooOld', version: 'v20.1.0' }, npm: { _tag: 'Missing' } }}
  />
);

export const HubUnavailable = () => (
  <HubUnavailableDialogView onRetry={noop} reason="Node.js was not found on PATH, so the hub could not start." />
);

const fd = {
  busyLabel: undefined,
  errorMessage: undefined,
  host: 'desktop' as const,
  installCommands: [{ label: 'winget install sharkdp.fd' }],
  isLinux: false,
  linuxHintLines: [],
  onExit: noop,
  onInstall: noop,
  onRecheck: noop,
  platform: 'win32',
  restart: false,
};

export const FdMissing = () => <FdRequiredDialogView {...fd} />;
export const FdInstalling = () => <FdRequiredDialogView {...fd} busyLabel="winget install sharkdp.fd" />;
export const FdInstallFailed = () => (
  <FdRequiredDialogView
    {...fd}
    errorMessage="Could not install. Close the application and install manually, then try again."
  />
);
export const FdRestartRequired = () => <FdRequiredDialogView {...fd} restart />;
export const FdLinux = () => (
  <FdRequiredDialogView
    {...fd}
    installCommands={[]}
    isLinux
    linuxHintLines={['sudo apt install fd-find', 'sudo dnf install fd-find']}
    platform="linux"
  />
);
