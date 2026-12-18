import { HandoffNoticesView } from './HandoffNoticesView.tsx';
import type { HandoffFailureNotice } from './HandoffNoticesView.tsx';

const meta = { title: 'Session Chat/HandoffNoticesView' };
export default meta;

const noop = () => undefined;
const handlers = {
  onArchive: noop,
  onDiscard: noop,
  onDismissOffer: noop,
  onKeepIt: noop,
  onRequestDismiss: noop,
  onRetry: noop,
  onToggleDocument: noop,
};
const failure: HandoffFailureNotice = {
  document: 'The saved handoff document.',
  message: 'Sending the handoff to the new session failed: boom. The handoff document is saved for retry.',
  retrying: false,
  retryDisabled: false,
  showDocument: false,
};

export const Failed = () => (
  <HandoffNoticesView archiveOffer={false} confirmingDismiss={false} failure={failure} {...handlers} />
);

export const FailedWithDocument = () => (
  <HandoffNoticesView
    archiveOffer={false}
    confirmingDismiss={false}
    failure={{ ...failure, showDocument: true }}
    {...handlers}
  />
);

export const Retrying = () => (
  <HandoffNoticesView
    archiveOffer={false}
    confirmingDismiss={false}
    failure={{ ...failure, retryDisabled: true, retrying: true }}
    {...handlers}
  />
);

export const ArchiveOffer = () => <HandoffNoticesView archiveOffer confirmingDismiss={false} {...handlers} />;

export const ConfirmDiscard = () => (
  <HandoffNoticesView archiveOffer={false} confirmingDismiss failure={failure} {...handlers} />
);
