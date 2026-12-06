import { useAtomSet, useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import ListItem from '@mui/material/ListItem';
import Typography from '@mui/material/Typography';
import type { FC, ReactNode } from 'react';

import { openHandoffLineageLinkAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import { handoffLineageAtom } from '../../../atoms/handoffLineage.atoms.ts';
import type { HandoffLineageRef } from '../../../host/handoffLineage.ts';
import { HANDOFF_MODE_DEFINITIONS } from '../../../host/handoffMode.ts';
import { HandoffLineageLink } from './HandoffLineageLink.tsx';

export const refTarget = (ref: HandoffLineageRef) => ({
  available: ref.entry !== undefined,
  launchTarget: ref.launchTarget,
  sessionId: ref.sessionId,
  title: ref.entry?.title,
});

const Block: FC<{ readonly children: ReactNode; readonly label: string }> = ({ children, label }) => (
  <ListItem sx={{ display: 'block', px: 1, py: 0.5 }}>
    <Box
      sx={{
        alignItems: 'center',
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
        borderStyle: 'dashed',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 1,
        px: 1.5,
        py: 0.75,
      }}
    >
      <Typography color="text.secondary" variant="body2">
        {label}
      </Typography>
      {children}
    </Box>
  </ListItem>
);

const ModeChip: FC<{ readonly mode: keyof typeof HANDOFF_MODE_DEFINITIONS }> = ({ mode }) => (
  <Chip label={HANDOFF_MODE_DEFINITIONS[mode].label} size="small" variant="outlined" />
);

/** First item of a Handoff target's transcript: the session it continues from. */
export const HandoffContinuesFromBlock: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ onClientError, sessionId }) => {
  const from = useAtomValue(handoffLineageAtom(sessionId))?.lineage.from;
  const open = useAtomSet(openHandoffLineageLinkAtomFn, { mode: 'promise' });
  if (from === undefined) return null;
  const target = refTarget(from);
  return (
    <Block label="This session continues from">
      <HandoffLineageLink direction="from" onClientError={onClientError} surface="block" target={target} />
      <ModeChip mode={from.mode} />
      {target.available ? (
        <Button
          onClick={() => {
            open({
              direction: 'from',
              launchTarget: target.launchTarget,
              sessionId: target.sessionId,
              surface: 'block',
            }).catch(onClientError);
          }}
          size="small"
        >
          Open
        </Button>
      ) : null}
    </Block>
  );
};

/** Under a source's "Handed off" marker: every Handoff target created from this session. */
export const HandoffContinuedInBlock: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ onClientError, sessionId }) => {
  const to = useAtomValue(handoffLineageAtom(sessionId))?.lineage.to ?? [];
  if (to.length === 0) return null;
  return (
    <Block label="Continued in">
      {to.map(ref => (
        <Box
          key={`${ref.launchTarget}:${ref.sessionId}`}
          sx={{ alignItems: 'center', display: 'inline-flex', gap: 0.5 }}
        >
          <HandoffLineageLink direction="to" onClientError={onClientError} surface="block" target={refTarget(ref)} />
          <ModeChip mode={ref.mode} />
        </Box>
      ))}
    </Block>
  );
};
