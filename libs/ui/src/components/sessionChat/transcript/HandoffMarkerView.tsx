import { useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import ListItem from '@mui/material/ListItem';
import Typography from '@mui/material/Typography';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';

import { handoffLineageAtom } from '../../../atoms/handoffLineage.atoms.ts';
import { LucideMuiIcon } from '../../LucideMuiIcon.tsx';
import { noopClientError } from '../../sessionHistory/noopClientError.ts';
import { refTarget } from '../handoffLineage/HandoffLineageBlocks.tsx';
import { HandoffLineageLink } from '../handoffLineage/HandoffLineageLink.tsx';
import type { HandoffMarker } from './workRegion/groupChatItems.ts';

/**
 * A turn whose handoff document the Harness accepted: one collapsed row, expanding to the document. With a `sessionId`
 * it links the session's latest Handoff target after the label.
 */
export const HandoffMarkerView: FC<{
  readonly marker: HandoffMarker;
  readonly onClientError?: (error: unknown) => void;
  readonly sessionId?: string;
}> = ({ marker, onClientError = noopClientError, sessionId }) => {
  const [expanded, setExpanded] = useState(false);
  const lineage = useAtomValue(handoffLineageAtom(sessionId ?? ''));
  const latest = sessionId === undefined ? undefined : lineage?.lineage.to.at(-1);
  return (
    <ListItem sx={{ display: 'block', px: 1, py: 0.5 }}>
      <Box sx={{ alignItems: 'center', display: 'flex', gap: 0.5 }}>
        <ButtonBase
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(open => !open);
          }}
          sx={{ alignItems: 'center', color: 'text.secondary', display: 'flex', gap: 0.5, typography: 'body2' }}
        >
          <LucideMuiIcon fontSize="small" icon={expanded ? ChevronDown : ChevronRight} />
          Handed off
        </ButtonBase>
        {latest === undefined ? null : (
          <>
            <Typography color="text.secondary" component="span" variant="body2">
              →
            </Typography>
            <HandoffLineageLink
              direction="to"
              onClientError={onClientError}
              surface="marker"
              target={refTarget(latest)}
            />
          </>
        )}
      </Box>
      {expanded ? (
        <Box sx={{ borderLeft: 2, borderColor: 'divider', mt: 0.5, pl: 1.5 }}>
          <Typography component="pre" sx={{ m: 0, whiteSpace: 'pre-wrap' }} variant="body2">
            {marker.document}
          </Typography>
        </Box>
      ) : null}
    </ListItem>
  );
};
