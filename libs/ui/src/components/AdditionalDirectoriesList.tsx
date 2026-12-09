import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import { X } from 'lucide-react';
import type { FC } from 'react';

import { LucideMuiIcon } from './LucideMuiIcon.tsx';

export const AdditionalDirectoriesList: FC<{
  readonly directories: readonly string[];
  readonly onRemove: (directory: string) => void;
}> = ({ directories, onRemove }) =>
  directories.length === 0 ? (
    <Typography color="text.secondary" variant="body2">
      None
    </Typography>
  ) : (
    directories.map(directory => (
      <Box key={directory} sx={{ alignItems: 'center', display: 'flex', gap: 1 }}>
        <Typography noWrap sx={{ flex: 1, minWidth: 0 }} title={directory} variant="body2">
          {directory}
        </Typography>
        <IconButton
          aria-label={`Remove ${directory}`}
          onClick={() => {
            onRemove(directory);
          }}
          size="small"
        >
          <LucideMuiIcon fontSize="small" icon={X} />
        </IconButton>
      </Box>
    ))
  );
