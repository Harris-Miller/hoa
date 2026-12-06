import { useAtomValue } from '@effect/atom-react';
import Typography from '@mui/material/Typography';
import type { FC } from 'react';

import { handoffLineageAtom, handoffLineageKey } from '../../../atoms/handoffLineage.atoms.ts';
import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import { handoffDocumentKey } from '../../../host/handoffLineage.ts';
import { HandoffLineageLink, refTarget } from './HandoffLineageLink.tsx';

/**
 * After a "Handed off" marker: an arrow and a link to the Handoff target created from that marker's own document
 * (nothing when none was recorded, e.g. its delivery failed or the target was never created).
 */
export const HandoffMarkerLink: FC<{
  /** The marker's document. */
  readonly document: string;
  readonly launchTarget: AgentLaunchTarget;
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ document, launchTarget, onClientError, sessionId }) => {
  const documentKey = handoffDocumentKey(document);
  const own = useAtomValue(handoffLineageAtom(handoffLineageKey(launchTarget, sessionId)))?.lineage.to.findLast(
    ref => ref.documentKey === documentKey,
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
