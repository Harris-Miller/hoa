import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { Workstream } from '@lib/ui';
import {
  directoryBasename,
  FieldLabel,
  LucideMuiIcon,
  pickerProjectsAtom,
  projectDefaultAtomFn,
  projectLabelWithCaption,
  setWorkstreamDefaultAtomFn,
  useDirectoryPicker,
} from '@lib/ui';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { FolderPlus, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { FC } from 'react';

/**
 * Sets, changes or clears a Workstream's default cwd and Additional directories. The values are copies: picking a Project
 * only prefills them, and nothing links the Workstream to it afterwards.
 */
export const WorkstreamDefaultDialog: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly onClose: () => void;
  readonly ws: Workstream;
}> = ({ onClientError, onClose, ws }) => {
  const renderPicker = useDirectoryPicker();
  const projects = useAtomValue(pickerProjectsAtom).filter(project => project.archivedAt === null);
  const resolveProject = useAtomSet(projectDefaultAtomFn, { mode: 'promise' });
  const setDefault = useAtomSet(setWorkstreamDefaultAtomFn, { mode: 'promise' });
  const [cwd, setCwd] = useState<string | undefined>(ws.defaultCwd ?? undefined);
  const [directories, setDirectories] = useState<readonly string[]>(ws.defaultAdditionalDirectories);
  // Only the latest Project pick may prefill: an older one resolving late must not overwrite it.
  const latestPick = useRef(0);
  const [picking, setPicking] = useState<'cwd' | 'directory' | undefined>(undefined);

  const save = (value: { readonly additionalDirectories: readonly string[]; readonly cwd: string } | null) => {
    setDefault({ id: ws.id, value }).then(onClose).catch(onClientError);
  };

  return (
    <>
      <Dialog fullWidth maxWidth="sm" onClose={onClose} open>
        <DialogTitle>Default folders for {ws.name}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 1 }}>
            New sessions in this Workstream start here. It is a copy of these folders, not a link to a Project, and it
            never changes sessions that already exist.
          </DialogContentText>
          {projects.length === 0 ? null : (
            <FieldLabel fullWidth htmlFor="workstream-default-project" label="Prefill from a Project">
              <TextField
                fullWidth
                id="workstream-default-project"
                onChange={event => {
                  const pick = latestPick.current;
                  resolveProject(event.target.value)
                    .then(resolved => {
                      if (pick !== latestPick.current) return;
                      setCwd(resolved.cwd);
                      setDirectories(resolved.additionalDirectories);
                    })
                    .catch(onClientError);
                }}
                select
                size="small"
                slotProps={{ select: { displayEmpty: true } }}
                value=""
              >
                <MenuItem disabled value="">
                  Choose a Project…
                </MenuItem>
                {projects.map(project => (
                  <MenuItem key={project.id} value={project.id}>
                    {projectLabelWithCaption(project, projects)}
                  </MenuItem>
                ))}
              </TextField>
            </FieldLabel>
          )}
          <Typography color="text.secondary" sx={{ mt: 1.5 }} variant="caption">
            Folder (cwd)
          </Typography>
          <Box sx={{ alignItems: 'center', display: 'flex', gap: 1 }}>
            <Typography noWrap sx={{ flex: 1, minWidth: 0 }} title={cwd} variant="body2">
              {cwd ?? 'None'}
            </Typography>
            {renderPicker === undefined ? null : (
              <Button
                onClick={() => {
                  setPicking('cwd');
                }}
                size="small"
                sx={{ textTransform: 'none' }}
              >
                Choose folder…
              </Button>
            )}
          </Box>
          <Typography color="text.secondary" sx={{ mt: 1 }} variant="caption">
            Additional directories
          </Typography>
          {directories.length === 0 ? (
            <Typography color="text.secondary" variant="body2">
              None
            </Typography>
          ) : (
            directories.map(directory => (
              <Box key={directory} sx={{ alignItems: 'center', display: 'flex', gap: 1 }}>
                <Typography noWrap sx={{ flex: 1, minWidth: 0 }} title={directory} variant="body2">
                  {directoryBasename(directory)}
                  <Typography color="text.secondary" component="span" sx={{ ml: 1 }} variant="caption">
                    {directory}
                  </Typography>
                </Typography>
                <IconButton
                  aria-label={`Remove ${directory}`}
                  onClick={() => {
                    setDirectories(current => current.filter(item => item !== directory));
                  }}
                  size="small"
                >
                  <LucideMuiIcon fontSize="small" icon={X} />
                </IconButton>
              </Box>
            ))
          )}
          {renderPicker === undefined ? null : (
            <Button
              onClick={() => {
                setPicking('directory');
              }}
              size="small"
              startIcon={<LucideMuiIcon fontSize="small" icon={FolderPlus} />}
              sx={{ mt: 1, textTransform: 'none' }}
            >
              Add directory…
            </Button>
          )}
        </DialogContent>
        <DialogActions>
          {ws.defaultCwd === null ? null : (
            <Button
              onClick={() => {
                save(null);
              }}
              sx={{ mr: 'auto' }}
            >
              Clear default
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button
            disabled={cwd === undefined}
            onClick={() => {
              if (cwd !== undefined) save({ additionalDirectories: directories.filter(dir => dir !== cwd), cwd });
            }}
            variant="contained"
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
      {picking === undefined || renderPicker === undefined
        ? null
        : renderPicker({
            onClose: () => {
              setPicking(undefined);
            },
            onSelect: directory => {
              if (picking === 'cwd') setCwd(directory);
              else setDirectories(current => (current.includes(directory) ? current : [...current, directory]));
            },
          })}
    </>
  );
};
