import { useAtomValue } from '@effect/atom-react';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { FC } from 'react';
import { memo, useMemo } from 'react';

import { Button } from '#ui/button';

import {
  selectedSessionLaunchTargetAtom,
  selectedSubagentCancellableAtom,
} from '../../../../atoms/backendState.atoms.ts';
import { useCancelSubagent } from '../../useCancelSubagent.ts';
import { useSessionChatSurface } from '../../useSessionChatSurface.tsx';
import type { ChatItemOf } from './chatItemOf.ts';
import { SubagentRow } from './SubagentRow.tsx';

const SubagentItemRow: FC<{ readonly childId: string; readonly launchTarget: AgentLaunchTarget }> = memo(
  ({ childId, launchTarget }) => {
    const cancellable = useAtomValue(selectedSubagentCancellableAtom(childId));
    const { onClientError } = useSessionChatSurface();
    const { cancel, cancelRequested } = useCancelSubagent(launchTarget, childId, onClientError);
    const action = useMemo(
      () =>
        cancellable ? (
          <Button className="text-warning" disabled={cancelRequested} onClick={cancel} size="sm" variant="ghost">
            Cancel
          </Button>
        ) : undefined,
      [cancellable, cancelRequested, cancel],
    );
    return (
      <li className="py-0.5">
        <SubagentRow action={action} childId={childId} />
      </li>
    );
  },
);
SubagentItemRow.displayName = 'SubagentItemRow';

/** A subagent Chat item in the parent transcript. */
export const SubagentItemView: FC<{ readonly item: ChatItemOf<'subagent'> }> = memo(({ item }) => {
  const launchTarget = useAtomValue(selectedSessionLaunchTargetAtom);
  return launchTarget === undefined ? null : (
    <SubagentItemRow childId={item.subagentSessionId} launchTarget={launchTarget} />
  );
});
SubagentItemView.displayName = 'SubagentItemView';
