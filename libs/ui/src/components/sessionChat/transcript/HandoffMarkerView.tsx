import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import ListItem from '@mui/material/ListItem';
import Typography from '@mui/material/Typography';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { FC, ReactNode } from 'react';

import { LucideMuiIcon } from '../../LucideMuiIcon.tsx';
import type { HandoffMarker } from './workRegion/groupChatItems.ts';

/**
 * A turn whose handoff document the Harness accepted: one collapsed row, expanding to the document. `lineageLink`, when
 * given, sits after the label.
 */
export const HandoffMarkerView: FC<{
  readonly lineageLink?: ReactNode;
  readonly marker: HandoffMarker;
}> = ({ lineageLink, marker }) => {
  const [expanded, setExpanded] = useState(false);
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
        {lineageLink}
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
