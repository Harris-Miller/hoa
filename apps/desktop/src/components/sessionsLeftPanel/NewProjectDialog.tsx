import { useAtomSet } from '@effect/atom-react';
import { defaultProjectName, WORKSPACE_FILE_EXTENSION } from '@lib/hoa-home';
import {
  AdditionalDirectoriesDialog,
  createProjectAtomFn,
  NewProjectDialogView,
  pickWorkspaceFile,
  projectFolderOf,
  unarchiveProjectAtomFn,
} from '@lib/ui';
import { hostRunPromise } from '@lib/ui/host-runtime';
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
      <NewProjectDialogView
        busy={busy}
        canEditDirectories={!isWorkspace}
        directories={directories}
        folder={folder}
        name={name}
        onChooseFolder={() => {
          setPickingFolder(true);
        }}
        onChooseWorkspaceFile={() => {
          hostRunPromise(pickWorkspaceFile)
            .then(picked => {
              if (picked !== undefined) choose(picked);
            })
            .catch(onClientError);
        }}
        onClose={onClose}
        onCreate={create}
        onEditDirectories={() => {
          setEditingDirectories(true);
        }}
        onNameChange={next => {
          setName(next);
          setNameEdited(true);
        }}
        onUnarchive={() => {
          if (refusal === undefined) return;
          unarchiveProject(refusal.collision.existingProjectId)
            .then(() => {
              onClose();
            })
            .catch(onClientError);
        }}
        open={!pickingFolder && !editingDirectories}
        refusal={refusal === undefined ? undefined : { archived: refusal.collision.archived, message: refusal.message }}
      />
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
