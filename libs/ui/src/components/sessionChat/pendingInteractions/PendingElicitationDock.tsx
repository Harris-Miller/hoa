import { agentLaunchTargetLabel } from '@lib/orchestration/harness/agentLaunchTarget';
import type { FC } from 'react';

import { useSessionChatSurface } from '../useSessionChatSurface.tsx';
import { PendingElicitationCard } from './PendingElicitationCard.tsx';
import { useElicitationReply } from './useElicitationReply.ts';
import { WaitingCount } from './WaitingCount.tsx';

/** The Pending elicitation, pinned between the transcript and the Composer. */
export const PendingElicitationDock: FC = () => {
  const { selectedLaunchTarget, selectedSession } = useSessionChatSurface();
  const { cancelElicitation, replyToElicitation } = useElicitationReply();

  if (selectedSession?.pendingElicitation === undefined || selectedLaunchTarget === undefined) {
    return null;
  }

  return (
    // Capped at 65% so the transcript stays visible.
    <div className="max-h-[65%] min-h-0 shrink overflow-y-auto px-2 py-1">
      <WaitingCount count={selectedSession.waitingElicitations?.length ?? 0} />
      <PendingElicitationCard
        agentTitle={agentLaunchTargetLabel(selectedLaunchTarget)}
        key={selectedSession.pendingElicitation.id}
        onAccept={(content, summary) => {
          replyToElicitation({ response: { action: 'accept', content }, summary });
        }}
        onCancel={cancelElicitation}
        onDecline={() => {
          replyToElicitation({ response: { action: 'decline' } });
        }}
        request={selectedSession.pendingElicitation.request}
      />
    </div>
  );
};
