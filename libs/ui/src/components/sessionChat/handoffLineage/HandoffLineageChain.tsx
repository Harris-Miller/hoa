import { useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { Archive } from 'lucide-react';
import type { FC } from 'react';

import { handoffChainAtom, handoffLineageKey } from '../../../atoms/handoffLineage.atoms.ts';
import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import type { HandoffChainNode } from '../../../host/handoffLineage.ts';
import { LucideMuiIcon } from '../../LucideMuiIcon.tsx';
import { DEFAULT_SESSION_TITLE } from '../../sessionHistory/sessionRowMeta.ts';
import { UNAVAILABLE_SESSION_LABEL } from './HandoffLineageLink.tsx';
import { useOpenHandoffLineageLink } from './useOpenHandoffLineageLink.ts';

/** Icon-only: drop the label gutter so the pill hugs the icon. */
const pillSx = { '& .MuiChip-icon': { m: 0 }, '& .MuiChip-label': { display: 'none' }, px: 0.5 } as const;

const ChainChip: FC<{
  readonly direction: 'from' | 'to';
  readonly node: HandoffChainNode;
  readonly onClientError: (error: unknown) => void;
}> = ({ direction, node, onClientError }) => {
  const open = useOpenHandoffLineageLink(onClientError);
  if (node.entry === undefined) {
    return (
      <Chip disabled label={UNAVAILABLE_SESSION_LABEL} size="small" sx={{ fontStyle: 'italic' }} variant="outlined" />
    );
  }
  const label = node.entry.title ?? DEFAULT_SESSION_TITLE;
  if (node.entry.archived === true) {
    // Archived sessions collapse to an icon-only pill; the title is on hover and in the accessible name.
    const archivedIcon = <LucideMuiIcon fontSize="inherit" icon={Archive} />;
    return (
      <Tooltip title={label}>
        {node.current ? (
          <Chip aria-current="true" aria-label={label} color="primary" icon={archivedIcon} size="small" sx={pillSx} />
        ) : (
          <Chip
            aria-label={label}
            icon={archivedIcon}
            onClick={() => {
              open({ direction, launchTarget: node.launchTarget, sessionId: node.sessionId, surface: 'chain' });
            }}
            size="small"
            sx={pillSx}
            variant="outlined"
          />
        )}
      </Tooltip>
    );
  }
  return node.current ? (
    <Chip aria-current="true" color="primary" label={label} size="small" />
  ) : (
    <Chip
      label={label}
      onClick={() => {
        open({ direction, launchTarget: node.launchTarget, sessionId: node.sessionId, surface: 'chain' });
      }}
      size="small"
      variant="outlined"
    />
  );
};

/**
 * The **Handoff lineage** chain of the selected session, e.g. `S ▸ [T1 · T2]`: every sibling target is a chip, the
 * current session highlighted, a session gone from History muted. Wraps to show them all; nothing without lineage.
 */
export const HandoffLineageChain: FC<{
  readonly launchTarget: AgentLaunchTarget;
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ launchTarget, onClientError, sessionId }) => {
  const chain = useAtomValue(handoffChainAtom(handoffLineageKey(launchTarget, sessionId)));
  if (chain.length === 0) return null;
  const currentGroup = chain.findIndex(group => group.some(node => node.current));
  return (
    <Box
      aria-label="Handoff lineage"
      component="nav"
      sx={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 0.5, px: 1, py: 0.5 }}
    >
      {chain.map((group, index) => (
        <Box
          key={group.map(node => `${node.launchTarget}:${node.sessionId}`).join(' ')}
          sx={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 0.5 }}
        >
          {index === 0 ? null : (
            <Typography color="text.secondary" component="span" variant="body2">
              ▸
            </Typography>
          )}
          {group.map(node => (
            <ChainChip
              direction={index < currentGroup ? 'from' : 'to'}
              key={`${node.launchTarget}:${node.sessionId}`}
              node={node}
              onClientError={onClientError}
            />
          ))}
        </Box>
      ))}
    </Box>
  );
};
