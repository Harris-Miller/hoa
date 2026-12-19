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
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
import { HandoffNoticesView } from './HandoffNoticesView.tsx';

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
      {...(state.archiveOffer
        ? {
            archiveOffer: {
              onArchive: () => {
                // The offer stays if archiving fails, so the user can try again.
                archive({ launchTarget: selectedLaunchTarget, sessionId: selectedSessionId })
                  .then(() => {
                    clearArchiveOffer(registry, selectedLaunchTarget, selectedSessionId);
                  })
                  .catch(onClientError);
              },
              onDismiss: () => {
                clearArchiveOffer(registry, selectedLaunchTarget, selectedSessionId);
              },
            },
          }
        : {})}
      {...(confirmingDismiss
        ? {
            dismissConfirm: {
              onDiscard: () => {
                setConfirmingDismiss(false);
                clearHandoffPending(registry, selectedLaunchTarget, selectedSessionId);
              },
              onKeepIt: () => {
                setConfirmingDismiss(false);
              },
            },
          }
        : {})}
      {...(pending === undefined
        ? {}
        : {
            failure: {
              detail: pending.failure.message,
              document: Redacted.value(pending.document),
              onRequestDismiss: () => {
                setConfirmingDismiss(true);
              },
              onRetry: () => {
                retry({ launchTarget: selectedLaunchTarget, sessionId: selectedSessionId }).catch(onClientError);
              },
              onToggleDocument: () => {
                setShowDocument(shown => !shown);
              },
              retrying: pending.retrying,
              retryDisabled: pending.retrying || running,
              showDocument,
              stage: pending.failure.stage,
            },
          })}
    />
  );
};
