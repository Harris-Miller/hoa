import { useAtomSet } from '@effect/atom-react';
import { defaultProjectName, WORKSPACE_FILE_EXTENSION } from '@lib/hoa-home';
import {
  AdditionalDirectoriesDialog,
  createProjectAtomFn,
  FieldLabel,
  pickWorkspaceFile,
  projectFolderOf,
  unarchiveProjectAtomFn,
} from '@lib/ui';
import { hostRunPromise } from '@lib/ui/host-runtime';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import type { FC } from 'react';

import { CreateSessionDirectoryPicker } from './CreateSessionDirectoryPicker.tsx';
import { collisionOf } from './projectCollision.ts';
import type { Collision } from './projectCollision.ts';

/**
 * New Project: Folder (or a Workspace file), Name (prefilled with the folder's name) and optional Additional directories.
 * An identical Project (same folder, same Additional directories in any order) is refused with an explanation, or, when the
 * match is archived, with an offer to unarchive it instead.
 */
export const NewProjectDialog: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly onClose: () => void;
}> = ({ onClientError, onClose }) => {
  const createProject = useAtomSet(createProjectAtomFn, { mode: 'promise' });
  const unarchiveProject = useAtomSet(unarchiveProjectAtomFn, { mode: 'promise' });
  const [folder, setFolder] = useState<string | undefined>();
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [directories, setDirectories] = useState<readonly string[]>([]);
  const [pickingFolder, setPickingFolder] = useState(false);
  const [editingDirectories, setEditingDirectories] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ readonly collision: Collision; readonly message: string } | undefined>();

  const isWorkspace = folder?.toLowerCase().endsWith(WORKSPACE_FILE_EXTENSION) === true;
  const choose = (path: string) => {
    setFolder(path);
    setRefusal(undefined);
    if (!nameEdited) setName(defaultProjectName(path));
    // A folder inside a git repo gets the Project at the repo's root, so the default name comes from the root.
    if (path.toLowerCase().endsWith(WORKSPACE_FILE_EXTENSION)) {
      setDirectories([]);
      return;
    }
    hostRunPromise(projectFolderOf(path))
      .then(root => {
        setName(current => (current === defaultProjectName(path) ? defaultProjectName(root) : current));
      })
      // The root only improves the default name; the folder's own name stays when git cannot answer.
      .catch(() => undefined);
  };

  const create = () => {
    if (folder === undefined) return;
    setBusy(true);
    createProject(
      isWorkspace
        ? { _tag: 'workspace', name, workspaceFile: folder }
        : { _tag: 'directory', additionalDirectories: directories, cwd: folder, name },
    )
      .then(() => {
        onClose();
      })
      .catch(async (error: unknown) => {
        const collision = collisionOf(error);
        if (collision === undefined) {
          onClientError(error);
          return;
        }
        const root = isWorkspace ? folder : await hostRunPromise(projectFolderOf(folder));
        const archived = collision.archived ? 'an archived Project' : 'a Project';
        setRefusal({
          collision,
          message:
            root === folder
              ? `${archived[0]?.toUpperCase()}${archived.slice(1)} with this folder and these Additional directories already exists.`
              : `This folder is inside the git repo at ${root}, which already has ${archived} with these Additional directories.`,
        });
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <>
      <Dialog fullWidth maxWidth="sm" onClose={onClose} open>
        <DialogTitle>New Project</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <FieldLabel fullWidth htmlFor="new-project-folder" label="Folder">
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <TextField
                  fullWidth
                  id="new-project-folder"
                  placeholder="Choose a folder or Workspace file"
                  size="small"
                  slotProps={{ input: { readOnly: true } }}
                  value={folder ?? ''}
                />
                <Button
                  onClick={() => {
                    setPickingFolder(true);
                  }}
                  size="small"
                  variant="outlined"
                >
                  Choose…
                </Button>
                <Button
                  onClick={() => {
                    hostRunPromise(pickWorkspaceFile)
                      .then(picked => {
                        if (picked !== undefined) choose(picked);
                      })
                      .catch(onClientError);
                  }}
                  size="small"
                  variant="outlined"
                >
                  Workspace file…
                </Button>
              </Stack>
            </FieldLabel>
            <FieldLabel fullWidth htmlFor="new-project-name" label="Name">
              <TextField
                fullWidth
                id="new-project-name"
                onChange={event => {
                  setName(event.target.value);
                  setNameEdited(true);
                }}
                size="small"
                value={name}
              />
            </FieldLabel>
            {isWorkspace ? null : (
              <FieldLabel fullWidth label="Additional directories">
                <Box sx={{ alignItems: 'center', display: 'flex', gap: 1 }}>
                  <Typography color="text.secondary" sx={{ flex: 1, overflowWrap: 'anywhere' }} variant="body2">
                    {directories.length === 0 ? 'None' : directories.join(', ')}
                  </Typography>
                  <Button
                    onClick={() => {
                      setEditingDirectories(true);
                    }}
                    size="small"
                    variant="outlined"
                  >
                    Edit…
                  </Button>
                </Box>
              </FieldLabel>
            )}
            {refusal === undefined ? null : (
              <Alert
                action={
                  refusal.collision.archived ? (
                    <Button
                      color="inherit"
                      onClick={() => {
                        unarchiveProject(refusal.collision.existingProjectId)
                          .then(() => {
                            onClose();
                          })
                          .catch(onClientError);
                      }}
                      size="small"
                    >
                      Unarchive
                    </Button>
                  ) : undefined
                }
                severity="warning"
              >
                {refusal.message}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button disabled={busy || folder === undefined || name.trim() === ''} onClick={create} variant="contained">
            Create
          </Button>
        </DialogActions>
      </Dialog>
      {pickingFolder ? (
        <CreateSessionDirectoryPicker
          allowWorkspaceFile={false}
          confirmLabel="Choose"
          onClose={() => {
            setPickingFolder(false);
          }}
          onSelectDirectory={path => {
            choose(path);
          }}
        />
      ) : null}
      {editingDirectories ? (
        <AdditionalDirectoriesDialog
          description="New sessions in this Project start with these directories as well."
          initial={directories}
          onClose={() => {
            setEditingDirectories(false);
          }}
          onSave={next => {
            setDirectories([...next]);
            setRefusal(undefined);
          }}
          title="Additional directories"
        />
      ) : null}
    </>
  );
};
