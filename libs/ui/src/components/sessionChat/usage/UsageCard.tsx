import LinearProgress from '@mui/material/LinearProgress';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { FC } from 'react';

import type { SessionUsage } from '../../../host/sessionUsage.ts';
import { formatUsageCost, usageBarColor, usagePercent } from './usageMetrics.ts';

const usageCardSx = {
  bgcolor: 'background.default',
  borderColor: 'divider',
  p: 1.5,
} as const;

export const UsageCard: FC<{ readonly usage: SessionUsage }> = ({ usage }) => {
  const percent = usagePercent(usage);
  const remaining = Math.max(0, usage.size - usage.used);

  return (
    <Paper sx={usageCardSx} variant="outlined">
      <Stack spacing={1}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline', justifyContent: 'space-between' }}>
          <Typography sx={{ fontWeight: 600 }} variant="body2">
            Context
          </Typography>
          <Typography variant="body2">{percent.toFixed(1)}%</Typography>
        </Stack>
        <LinearProgress
          aria-label="Context window usage"
          aria-valuetext={`${usage.used.toLocaleString()} of ${usage.size.toLocaleString()} tokens`}
          color={usageBarColor(percent)}
          max={usage.size}
          min={0}
          value={usage.used}
          variant="determinate"
        />
        <Typography color="text.secondary" variant="caption">
          {`${usage.used.toLocaleString()} used · ${remaining.toLocaleString()} remaining · ${usage.size.toLocaleString()} window`}
        </Typography>
        {usage.cost !== undefined ? (
          <Typography variant="body2">
            Cost: <strong>{formatUsageCost(usage.cost)}</strong>
          </Typography>
        ) : null}
      </Stack>
    </Paper>
  );
};
