import { useAtomValue } from '@effect/atom-react';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { FC } from 'react';

import { handoffLineageAtom, handoffLineageKey } from '../../../atoms/handoffLineage.atoms.ts';
import { markerTargetsOf } from '../../../host/handoffLineage.ts';
import { HandoffLineageLink } from './HandoffLineageLink.tsx';
import { refTarget } from './lineageTarget.ts';

/**
 * After a "Handed off" marker: an arrow and a link to every Handoff target created from that very marker (a retry's too), matched by the
 * marker's `submit_handoff` tool call (so identical documents never share a link). Nothing when none was recorded, e.g.
 * its delivery failed or the target was never created.
 */
export const HandoffMarkerLink: FC<{
  readonly launchTarget: AgentLaunchTarget;
  /** The marker's id (`HandoffMarker.id`). */
  readonly markerId: string;
  /** The most recent marker of the transcript: the one a lineage recorded before anchors existed links. */
  readonly isLast: boolean;
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ isLast, launchTarget, markerId, onClientError, sessionId }) => {
  const own = markerTargetsOf(
    useAtomValue(handoffLineageAtom(handoffLineageKey(launchTarget, sessionId)))?.lineage.to ?? [],
    markerId,
    isLast,
  );
  if (own.length === 0) return null;
  return (
    <>
      <span className="text-sm text-muted-foreground">→</span>
      {own.map(ref => (
        <HandoffLineageLink
          direction="to"
          key={`${ref.launchTarget}:${ref.sessionId}`}
          onClientError={onClientError}
          surface="marker"
          target={refTarget(ref)}
        />
      ))}
    </>
  );
};
