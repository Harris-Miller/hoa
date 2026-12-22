import { RegistryContext, useAtomSet, useAtomValue } from '@effect/atom-react';
import { Atom } from 'effect/reactivity';
import { GitFork } from 'lucide-react';
import { useContext, useEffect } from 'react';
import type { FC } from 'react';
import { toast } from 'sonner';

import {
  selectedBackendHarnessCanTakeDirectoriesAtom,
  selectedSessionAtom,
  selectedSessionIdAtom,
} from '../../../atoms/backendState.atoms.ts';
import { messageForkModeAtom } from '../../../atoms/messageActions.atoms.ts';
import { forkPointForItem } from '../../../host/forkPoint.ts';
import type { ForkPoint } from '../../../host/forkPoint.ts';
import { FocusableTooltipButton } from '../../FocusableTooltipButton.tsx';
import { ForkDialog } from '../composer/ForkDialog.tsx';
import { useForkSurface } from '../useSessionChatSurface.tsx';
import { MESSAGE_ACTION_REVEAL_CLASS } from './messageActionReveal.ts';

/** Fork dialog state, outside the button so the dialog survives the button remounting or flipping variant. `atMessage` is set for "Fork from here". */
const forkDialogAtom = Atom.make<{ readonly atMessage?: ForkPoint } | undefined>(undefined);

/** Renders the Fork dialog once, in a stable parent (the transcript). Closes when the Selected session changes. */
export const ForkSessionDialogHost: FC = () => {
  const { selectedLaunchTarget } = useForkSurface();
  const dialog = useAtomValue(forkDialogAtom);
  const setDialog = useAtomSet(forkDialogAtom);
  const sessionId = useAtomValue(selectedSessionIdAtom);
  useEffect(() => {
    setDialog(undefined);
  }, [sessionId, setDialog]);
  if (dialog === undefined || selectedLaunchTarget === undefined) return null;
  return (
    <ForkDialog
      {...(dialog.atMessage === undefined ? {} : { atMessage: dialog.atMessage })}
      launchTarget={selectedLaunchTarget}
      onClose={() => {
        setDialog(undefined);
      }}
    />
  );
};

/** Whether the footer shows a fork button for `itemId` (so it renders even when the Copy button is hidden). */
export const useHasForkButton = (itemId: string): boolean => useAtomValue(messageForkModeAtom(itemId)) !== 'hidden';

const ForkButton: FC<{ readonly atMessageMode: boolean; readonly itemId: string }> = ({ atMessageMode, itemId }) => {
  const { canForkBase, forkUnavailableReason, onClientError, requestFork } = useForkSurface();
  const canTakeDirectories = useAtomValue(selectedBackendHarnessCanTakeDirectoriesAtom);
  const setDialog = useAtomSet(forkDialogAtom);
  const registry = useContext(RegistryContext);
  const fork = (atMessage?: ForkPoint) => {
    if (canTakeDirectories) setDialog(atMessage === undefined ? {} : { atMessage });
    else requestFork(undefined, atMessage)?.catch(onClientError);
  };
  const label = atMessageMode ? 'Fork from here' : 'Fork';
  return (
    <FocusableTooltipButton
      aria-label={label}
      className={MESSAGE_ACTION_REVEAL_CLASS}
      {...(canForkBase ? {} : { description: forkUnavailableReason })}
      disabled={!canForkBase}
      onClick={() => {
        if (!atMessageMode) {
          fork();
          return;
        }
        // Resolved at click time: streaming may have merged later messages into this bubble since it rendered.
        const transcript = registry.get(selectedSessionAtom)?.transcript;
        if (transcript === undefined) return;
        forkPointForItem(transcript, itemId)
          .then(atMessage => {
            if (atMessage !== undefined) fork(atMessage);
          })
          .catch(() => {
            toast.error('Could not fork the session');
          });
      }}
      size="icon-xs"
      tooltip={forkUnavailableReason ?? (atMessageMode ? 'Fork from here' : 'Fork this session')}
      variant="ghost"
    >
      <GitFork aria-hidden />
    </FocusableTooltipButton>
  );
};

/**
 * Fork on an agent message, with the gating, disabled reasons, directories dialog and action the session strip's Fork
 * had. `at-message` forks at that message ("Fork from here", providers that fork at a message); `session` forks the
 * whole session (last agent message only). Renders nothing when hidden. Needs a `group/copy` ancestor.
 */
export const ForkFromHereButton: FC<{ readonly itemId: string }> = ({ itemId }) => {
  const mode = useAtomValue(messageForkModeAtom(itemId));
  // Split so surfaces without a fork surface (Subagent views, where the mode is always hidden) never need one.
  return mode === 'hidden' ? null : <ForkButton atMessageMode={mode === 'at-message'} itemId={itemId} />;
};
