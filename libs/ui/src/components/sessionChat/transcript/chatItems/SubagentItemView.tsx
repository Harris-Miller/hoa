import { useAtomValue } from '@effect/atom-react';
import Button from '@mui/material/Button';
import ListItem from '@mui/material/ListItem';
import type { FC } from 'react';
import { memo, useMemo } from 'react';

import {
  selectedSessionLaunchTargetAtom,
  selectedSubagentCancellableAtom,
} from '../../../../atoms/backendState.atoms.ts';
import type { AgentLaunchTarget } from '../../../../host/agentLaunchTarget.ts';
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
          <Button color="warning" disabled={cancelRequested} onClick={cancel} size="small">
            Cancel
          </Button>
        ) : undefined,
      [cancellable, cancelRequested, cancel],
    );
    return (
      <ListItem sx={{ display: 'block', py: 0.25 }}>
        <SubagentRow action={action} childId={childId} />
      </ListItem>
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
