import { RegistryContext, useAtomSet, useAtomValue } from '@effect/atom-react';
import { Redacted } from 'effect';
import { useContext, useState } from 'react';
import type { FC } from 'react';

import { archiveSessionAtomFn, retryHandoffAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import {
  clearArchiveOffer,
  clearHandoffPending,
  handoffRunningAtom,
  handoffSourceAtom,
  handoffSourceKey,
} from '../../../atoms/handoffState.atoms.ts';
import type { HandoffFailureStage } from '../../../atoms/handoffState.atoms.ts';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
import { HandoffNoticesView } from './HandoffNoticesView.tsx';

const STAGE_LABEL: Readonly<Record<HandoffFailureStage, string>> = {
  configure: 'Configuring the new session failed',
  create: 'Creating the new session failed',
  interrupted: 'The Handoff was interrupted',
  prompt: 'Sending the handoff to the new session failed',
  unavailable: 'The target agent is not available',
};

/**
 * The source session's Handoff notices: the failed delivery (document saved, Retry, View document, confirmed Dismiss)
 * and, after a completed Handoff, the offer to archive the source.
 */
export const HandoffNotices: FC = () => {
  const { onClientError, selectedLaunchTarget, selectedSessionId } = useSessionChatSurface();
  const registry = useContext(RegistryContext);
  const key =
    selectedLaunchTarget === undefined || selectedSessionId === undefined
      ? ''
      : handoffSourceKey(selectedLaunchTarget, selectedSessionId);
  const state = useAtomValue(handoffSourceAtom(key));
  const running = useAtomValue(handoffRunningAtom);
  const retry = useAtomSet(retryHandoffAtomFn, { mode: 'promise' });
  const archive = useAtomSet(archiveSessionAtomFn, { mode: 'promise' });
  const [showDocument, setShowDocument] = useState(false);
  const [confirmingDismiss, setConfirmingDismiss] = useState(false);

  if (state === undefined || selectedLaunchTarget === undefined || selectedSessionId === undefined) {
    return null;
  }
  const { pending } = state;

  return (
    <HandoffNoticesView
      archiveOffer={state.archiveOffer}
      confirmingDismiss={confirmingDismiss}
      {...(pending === undefined
        ? {}
        : {
            failure: {
              document: Redacted.value(pending.document),
              message: `${STAGE_LABEL[pending.failure.stage]}${pending.failure.message.length > 0 ? `: ${pending.failure.message}` : ''}. The handoff document is saved for retry.`,
              retrying: pending.retrying,
              retryDisabled: pending.retrying || running,
              showDocument,
            },
          })}
      onArchive={() => {
        // The offer stays if archiving fails, so the user can try again.
        archive({ launchTarget: selectedLaunchTarget, sessionId: selectedSessionId })
          .then(() => {
            clearArchiveOffer(registry, selectedLaunchTarget, selectedSessionId);
          })
          .catch(onClientError);
      }}
      onDiscard={() => {
        setConfirmingDismiss(false);
        clearHandoffPending(registry, selectedLaunchTarget, selectedSessionId);
      }}
      onDismissOffer={() => {
        clearArchiveOffer(registry, selectedLaunchTarget, selectedSessionId);
      }}
      onKeepIt={() => {
        setConfirmingDismiss(false);
      }}
      onRequestDismiss={() => {
        setConfirmingDismiss(true);
      }}
      onRetry={() => {
        retry({ launchTarget: selectedLaunchTarget, sessionId: selectedSessionId }).catch(onClientError);
      }}
      onToggleDocument={() => {
        setShowDocument(shown => !shown);
      }}
    />
  );
};
