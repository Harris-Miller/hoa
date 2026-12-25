import { useAtomSet } from '@effect/atom-react';

import { respondElicitationAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import type { ElicitationReply } from '../../../atoms/chat.atoms.ts';
import { useSessionChatSurface } from '../useSessionChatSurface.tsx';

/** Replies to the Selected session's Pending elicitation; shared by the elicitation dock and the Composer's Escape. */
export const useElicitationReply = () => {
  const { onClientError, selectedLaunchTarget, selectedSession } = useSessionChatSurface();
  const respondElicitation = useAtomSet(respondElicitationAtomFn, { mode: 'promise' });

  const replyToElicitation = (reply: ElicitationReply) => {
    if (selectedLaunchTarget === undefined || selectedSession?.pendingElicitation === undefined) {
      return;
    }
    respondElicitation({
      ...reply,
      displayed: selectedSession.pendingElicitation,
      launchTarget: selectedLaunchTarget,
      sessionId: selectedSession.sessionId,
    }).catch(onClientError);
  };

  const cancelElicitation = () => {
    replyToElicitation({ response: { action: 'cancel' } });
  };

  return { cancelElicitation, replyToElicitation };
};
