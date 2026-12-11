import { useAtomSet, useAtomValue } from '@effect/atom-react';
import {
  extraFoldersIgnoredAtom,
  LucideMuiIcon,
  pickerProjectsAtom,
  projectCaption,
  projectFoldsAtom,
  projectLabel,
  projectOfRecord,
  selectedAtom,
  selectedSessionAtom,
  selectedSessionProjectIdAtom,
  selectVirtualProjectAtomFn,
  SessionDirectoriesButton,
  VirtualDirectoriesButton,
  virtualMaterializingAtom,
  virtualSessionAtom,
} from '@lib/ui';
import Box from '@mui/material/Box';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Tooltip from '@mui/material/Tooltip';
import { FolderOpen } from 'lucide-react';
import { useState } from 'react';
import type { FC, MouseEvent } from 'react';

/** Desktop Session cwd strip (tucked by SessionChatBody aboveComposer). Clickable only for Virtual. */
export const SessionCwdStrip: FC<{ readonly onClientError: (error: unknown) => void }> = ({ onClientError }) => {
  const selected = useAtomValue(selectedAtom);
  const selectedSession = useAtomValue(selectedSessionAtom);
  const selectedProjectId = useAtomValue(selectedSessionProjectIdAtom);
  const virtual = useAtomValue(virtualSessionAtom);
  const inFlight = useAtomValue(virtualMaterializingAtom);
  const extraFoldersIgnored = useAtomValue(extraFoldersIgnoredAtom);
  const projects = useAtomValue(pickerProjectsAtom);
  const folds = useAtomValue(projectFoldsAtom);
  const selectProject = useAtomSet(selectVirtualProjectAtomFn, { mode: 'promise' });
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);

  if (selected === undefined) {
    return null;
  }

  const isVirtual = selected._tag === 'Virtual';
  const record = isVirtual ? virtual : selectedSession;
  const cwd = record?.cwd;
  // A session in a Workspace project reads as that Project (the cwd is its first folder), else as its cwd.
  const current =
    record === undefined || cwd === undefined
      ? undefined
      : projectOfRecord(
          projects,
          { ...record, cwd, projectId: isVirtual ? virtual?.projectId : selectedProjectId },
          folds,
        );
  const label = cwd === undefined ? 'Choose Project' : current === undefined ? cwd : projectLabel(current);
  const canPick = isVirtual && !inFlight;

  return (
    <>
      <Box
        component={canPick ? 'button' : 'div'}
        disabled={canPick ? false : undefined}
        onClick={
          canPick
            ? (event: MouseEvent<HTMLElement>) => {
                setMenuAnchor(event.currentTarget);
              }
            : undefined
        }
        sx={{
          '&:disabled': { opacity: 0.5 },
          '&:hover:not(:disabled)': canPick ? { color: 'text.primary' } : undefined,
          alignItems: 'center',
          background: 'none',
          border: 'none',
          color: 'inherit',
          cursor: canPick ? 'pointer' : 'default',
          display: 'inline-flex',
          font: 'inherit',
          fontSize: 12,
          gap: 0.75,
          opacity: isVirtual && inFlight ? 0.5 : 1,
          p: 0,
        }}
        type={canPick ? 'button' : undefined}
      >
        <LucideMuiIcon icon={FolderOpen} sx={{ fontSize: 14 }} />
        <span>{label}</span>
        {extraFoldersIgnored ? (
          <Tooltip title="This agent does not support additional directories, so only the first folder is used.">
            <Box component="span" sx={{ color: 'warning.main', fontSize: 11 }}>
              additional directories ignored
            </Box>
          </Tooltip>
        ) : null}
      </Box>
      {isVirtual ? (
        <VirtualDirectoriesButton onClientError={onClientError} />
      ) : (
        <SessionDirectoriesButton onClientError={onClientError} />
      )}
      <Menu
        anchorEl={menuAnchor}
        onClose={() => {
          setMenuAnchor(null);
        }}
        open={menuAnchor !== null && isVirtual}
      >
        {projects.map(project => (
          <MenuItem
            key={project.id}
            disabled={project.archivedAt !== null}
            onClick={() => {
              setMenuAnchor(null);
              selectProject(project.id).catch(onClientError);
            }}
            selected={project.id === current?.id}
          >
            <ListItemText primary={projectLabel(project)} secondary={projectCaption(project, projects)} />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
};
