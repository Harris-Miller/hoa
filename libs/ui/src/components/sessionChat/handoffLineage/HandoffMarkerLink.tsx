import { useAtomValue } from '@effect/atom-react';
import Typography from '@mui/material/Typography';
import type { FC } from 'react';

import { handoffLineageAtom, handoffLineageKey } from '../../../atoms/handoffLineage.atoms.ts';
import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import { handoffMarkerId } from '../../../host/handoffLineage.ts';
import { HandoffLineageLink, refTarget } from './HandoffLineageLink.tsx';

/**
 * After a "Handed off" marker: an arrow and a link to the Handoff target created from that very marker, matched by the
 * marker's `submit_handoff` tool call (so identical documents never share a link). Nothing when none was recorded, e.g.
 * its delivery failed or the target was never created.
 */
export const HandoffMarkerLink: FC<{
  readonly launchTarget: AgentLaunchTarget;
  /** The marker's id (`HandoffMarker.id`). */
  readonly markerId: string;
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ launchTarget, markerId, onClientError, sessionId }) => {
  const own = useAtomValue(handoffLineageAtom(handoffLineageKey(launchTarget, sessionId)))?.lineage.to.find(
    ref => ref.toolCallId !== undefined && handoffMarkerId(ref.toolCallId) === markerId,
  );
  if (own === undefined) return null;
  return (
    <>
      <Typography color="text.secondary" component="span" variant="body2">
        →
      </Typography>
      <HandoffLineageLink direction="to" onClientError={onClientError} surface="marker" target={refTarget(own)} />
    </>
  );
};
