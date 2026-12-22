import { RegistryContext, useAtomSet, useAtomValue } from '@effect/atom-react';
import { GitFork } from 'lucide-react';
import { useContext } from 'react';
import type { FC } from 'react';
import { toast } from 'sonner';

import { selectedSessionAtom } from '../../../atoms/backendState.atoms.ts';
import { forkSessionAtMessageAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import { forkFromHereAvailableAtom } from '../../../atoms/messageActions.atoms.ts';
import { selectedActiveSessionAtom } from '../../../atoms/selectedActiveSession.atoms.ts';
import { forkMessageIdForItem } from '../../../host/sessionUpdateReducer.ts';
import { FocusableTooltipButton } from '../../FocusableTooltipButton.tsx';
import { MESSAGE_ACTION_REVEAL_CLASS } from './CopyMessageButton.tsx';

/** "Fork from here" on an agent message; renders nothing unless the gating atom allows it. Needs a `group/copy` ancestor. */
export const ForkFromHereButton: FC<{ readonly itemId: string }> = ({ itemId }) => {
  const available = useAtomValue(forkFromHereAvailableAtom(itemId));
  const active = useAtomValue(selectedActiveSessionAtom);
  const registry = useContext(RegistryContext);
  const fork = useAtomSet(forkSessionAtMessageAtomFn, { mode: 'promise' });
  if (!available || active?.cwd === undefined) return null;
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
