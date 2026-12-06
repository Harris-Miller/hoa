import { useAtomSet, useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import { ChevronRight } from 'lucide-react';
import { Fragment } from 'react';
import type { FC } from 'react';

import { openHandoffLineageLinkAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import { handoffLineageAtom } from '../../../atoms/handoffLineage.atoms.ts';
import { LucideMuiIcon } from '../../LucideMuiIcon.tsx';
import { DEFAULT_SESSION_TITLE } from '../../sessionHistory/sessionRowMeta.ts';
import { UNAVAILABLE_SESSION_LABEL } from './HandoffLineageLink.tsx';

/**
 * The whole Handoff lineage of the Selected session as a breadcrumb of chips: ancestors, the current session
 * (filled), then descendants. Renders nothing without lineage.
 */
export const HandoffLineageChain: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ onClientError, sessionId }) => {
  const lineage = useAtomValue(handoffLineageAtom(sessionId));
  const open = useAtomSet(openHandoffLineageLinkAtomFn, { mode: 'promise' });
  if (lineage === undefined || lineage.chain.links.length < 2) return null;
  const { links, more } = lineage.chain;
  const currentAt = links.findIndex(link => link.current);

  return (
    <Box
      aria-label="Handoff lineage"
      component="nav"
      sx={{ alignItems: 'center', display: 'flex', flexShrink: 0, flexWrap: 'wrap', gap: 0.5, px: 1.5, py: 0.5 }}
    >
      {links.map((link, index) => {
        const available = link.entry !== undefined;
        const label = available ? (link.entry?.title ?? DEFAULT_SESSION_TITLE) : UNAVAILABLE_SESSION_LABEL;
        return (
          <Fragment key={`${link.launchTarget}:${link.sessionId}`}>
            {index === 0 ? null : (
              <LucideMuiIcon fontSize="small" icon={ChevronRight} sx={{ color: 'text.disabled' }} />
            )}
            {link.current ? (
              <Chip aria-current="true" color="primary" label={label} size="small" />
            ) : available ? (
              <Chip
                clickable
                label={label}
                onClick={() => {
                  open({
                    direction: index < currentAt ? 'from' : 'to',
                    launchTarget: link.launchTarget,
                    sessionId: link.sessionId,
                    surface: 'chain',
                  }).catch(onClientError);
                }}
                size="small"
                variant="outlined"
              />
            ) : (
              <Chip disabled label={label} size="small" sx={{ fontStyle: 'italic' }} variant="outlined" />
            )}
          </Fragment>
        );
      })}
      {more > 0 ? (
        <Typography color="text.secondary" variant="caption">
          +{more} more Handoff {more === 1 ? 'target' : 'targets'}
        </Typography>
      ) : null}
    </Box>
  );
};
