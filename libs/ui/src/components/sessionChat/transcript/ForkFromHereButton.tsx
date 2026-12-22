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
import { forkSessionAtMessageAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import { messageForkModeAtom } from '../../../atoms/messageActions.atoms.ts';
import { selectedActiveSessionAtom } from '../../../atoms/selectedActiveSession.atoms.ts';
import { forkMessageIdForItem } from '../../../host/sessionUpdateReducer.ts';
import { FocusableTooltipButton } from '../../FocusableTooltipButton.tsx';
import { ForkDialog } from '../composer/ForkDialog.tsx';
import { useForkSurface } from '../useSessionChatSurface.tsx';
import { MESSAGE_ACTION_REVEAL_CLASS } from './CopyMessageButton.tsx';

/** Whole-session Fork dialog open state, outside the button so the dialog survives the button remounting or flipping variant. */
const forkDialogOpenAtom = Atom.make(false);

/** Renders the whole-session Fork dialog once, in a stable parent (the transcript). Closes when the Selected session changes. */
export const ForkSessionDialogHost: FC = () => {
  const { selectedLaunchTarget } = useForkSurface();
  const open = useAtomValue(forkDialogOpenAtom);
  const setOpen = useAtomSet(forkDialogOpenAtom);
  const sessionId = useAtomValue(selectedSessionIdAtom);
  useEffect(() => {
    setOpen(false);
  }, [sessionId, setOpen]);
  if (!open || selectedLaunchTarget === undefined) return null;
  return (
    <ForkDialog
      launchTarget={selectedLaunchTarget}
      onClose={() => {
        setOpen(false);
      }}
    />
  );
};

/** Whole-session Fork on the last agent message: same gating, reasons, dialog and action the session strip used to have. */
const ForkSessionButton: FC = () => {
  const { canForkBase, forkUnavailableReason, onClientError, requestFork } = useForkSurface();
  const canTakeDirectories = useAtomValue(selectedBackendHarnessCanTakeDirectoriesAtom);
  const setForking = useAtomSet(forkDialogOpenAtom);
  return (
    <FocusableTooltipButton
      aria-label="Fork"
      className={MESSAGE_ACTION_REVEAL_CLASS}
      {...(canForkBase ? {} : { description: forkUnavailableReason })}
      disabled={!canForkBase}
      onClick={() => {
        if (canTakeDirectories) setForking(true);
        else requestFork()?.catch(onClientError);
      }}
      size="icon-xs"
      tooltip={forkUnavailableReason ?? 'Fork this session'}
      variant="ghost"
    >
      <GitFork aria-hidden />
    </FocusableTooltipButton>
  );
};

/** Whether the footer shows a fork button for `itemId` (so it renders even when the Copy button is hidden). */
export const useHasForkButton = (itemId: string): boolean => {
  const mode = useAtomValue(messageForkModeAtom(itemId));
  const active = useAtomValue(selectedActiveSessionAtom);
  return mode === 'session' || (mode === 'at-message' && active?.cwd !== undefined);
};

/**
 * Fork on an agent message. `at-message` forks at that message ("Fork from here", providers that fork at a message);
 * `session` forks the whole session (last agent message only). Renders nothing otherwise. Needs a `group/copy` ancestor.
 */
export const ForkFromHereButton: FC<{ readonly itemId: string }> = ({ itemId }) => {
  const mode = useAtomValue(messageForkModeAtom(itemId));
  const active = useAtomValue(selectedActiveSessionAtom);
  const registry = useContext(RegistryContext);
  const fork = useAtomSet(forkSessionAtMessageAtomFn, { mode: 'promise' });
  if (mode === 'session') return <ForkSessionButton />;
  if (mode !== 'at-message' || active?.cwd === undefined) return null;
  const { cwd, launchTarget, sessionId } = active;
  return (
    <FocusableTooltipButton
      aria-label="Fork from here"
      className={MESSAGE_ACTION_REVEAL_CLASS}
      onClick={() => {
        // Resolved at click time: streaming may have merged later messages into this bubble since it rendered.
        const transcript = registry.get(selectedSessionAtom)?.transcript;
        const atMessageId = transcript === undefined ? undefined : forkMessageIdForItem(transcript, itemId);
        if (atMessageId === undefined) return;
        fork({ atMessageId, cwd, launchTarget, sessionId }).catch(() => {
          toast.error('Could not fork the session');
        });
      }}
      size="icon-xs"
      tooltip="Fork from here"
      variant="ghost"
    >
      <GitFork aria-hidden />
    </FocusableTooltipButton>
  );
};
