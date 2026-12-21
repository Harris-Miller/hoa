import { VscodeExtensionUpdateDialogView } from './VscodeExtensionUpdateDialogView.tsx';
import type { ExtensionUpdateStatus } from './VscodeExtensionUpdateDialogView.tsx';

const meta = { title: 'Providers/VscodeExtensionUpdateDialogView' };
export default meta;

const noop = () => undefined;
const view = (status: ExtensionUpdateStatus) => (
  <VscodeExtensionUpdateDialogView
    comparison=", newer than the v0.1.0 installed in VS Code"
    onClose={noop}
    onInstall={noop}
    onSkip={noop}
    reloadNote="Reload the window to use it."
    status={status}
    version="0.2.0"
  />
);

export const Offer = () => view({ _tag: 'Idle' });
export const Running = () => view({ _tag: 'Running' });
export const Done = () => view({ _tag: 'Done' });
export const Failed = () =>
  view({
    _tag: 'Failed',
    manualSteps: <p className="text-muted-foreground">Install it by hand: /path/to/extension.vsix</p>,
    message: 'code: command not found',
  });
