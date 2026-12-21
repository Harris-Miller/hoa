import { HandoffNoticesView } from './HandoffNoticesView.tsx';
import type { HandoffFailureNotice } from './HandoffNoticesView.tsx';

const meta = { title: 'Prompt Composer/HandoffNoticesView' };
export default meta;

const noop = () => undefined;
const failure: HandoffFailureNotice = {
  detail: 'boom',
  document: 'The saved handoff document.',
  onRequestDismiss: noop,
  onRetry: noop,
  onToggleDocument: noop,
  retrying: false,
  retryDisabled: false,
  showDocument: false,
  stage: 'prompt',
};
const dismissConfirm = { onDiscard: noop, onKeepIt: noop };

export const Failed = () => <HandoffNoticesView failure={failure} />;

export const FailedWithDocument = () => <HandoffNoticesView failure={{ ...failure, showDocument: true }} />;

export const Retrying = () => <HandoffNoticesView failure={{ ...failure, retryDisabled: true, retrying: true }} />;

export const ArchiveOffer = () => <HandoffNoticesView archiveOffer={{ onArchive: noop, onDismiss: noop }} />;

export const ConfirmDiscard = () => <HandoffNoticesView dismissConfirm={dismissConfirm} failure={failure} />;
