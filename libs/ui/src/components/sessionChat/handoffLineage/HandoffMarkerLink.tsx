import { useAtomValue } from '@effect/atom-react';
import Typography from '@mui/material/Typography';
import type { FC } from 'react';

import { handoffLineageAtom } from '../../../atoms/handoffLineage.atoms.ts';
import { HandoffLineageLink, refTarget } from './HandoffLineageLink.tsx';

/** After a source's last "Handed off" marker: an arrow and a link to its most recent Handoff target (nothing without one). */
export const HandoffMarkerLink: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ onClientError, sessionId }) => {
  const latest = useAtomValue(handoffLineageAtom(sessionId))?.lineage.to.at(-1);
  if (latest === undefined) return null;
  return (
    <>
      <Typography color="text.secondary" component="span" variant="body2">
        →
      </Typography>
      <HandoffLineageLink direction="to" onClientError={onClientError} surface="marker" target={refTarget(latest)} />
    </>
  );
};
