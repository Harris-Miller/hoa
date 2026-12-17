import type { FC } from 'react';

import { Alert } from '#ui/alert';
import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';
import { Input } from '#ui/input';
import { Label } from '#ui/label';

/**
 * Presentational New Project dialog. `open` goes false while a nested picker is up: Base UI's modal focus trap
 * and outside-press dismissal would otherwise fight the picker's own modal portaled outside its popup. The owner keeps all state.
 */
export const NewProjectDialogView: FC<{
  readonly busy: boolean;
  readonly canEditDirectories: boolean;
  readonly directories: readonly string[];
  readonly folder: string | undefined;
  readonly name: string;
  readonly onChooseFolder: () => void;
  readonly onChooseWorkspaceFile: () => void;
  readonly onClose: () => void;
  readonly onCreate: () => void;
  readonly onEditDirectories: () => void;
  readonly onNameChange: (name: string) => void;
  readonly onUnarchive: () => void;
  readonly open: boolean;
  readonly refusal: { readonly archived: boolean; readonly message: string } | undefined;
}> = ({
  busy,
  canEditDirectories,
  directories,
  folder,
  name,
  onChooseFolder,
  onChooseWorkspaceFile,
  onClose,
  onCreate,
  onEditDirectories,
  onNameChange,
  onUnarchive,
  open,
  refusal,
}) => (
  <Dialog
    onOpenChange={next => {
      if (!next) onClose();
    }}
    open={open}
  >
    <DialogContent className="sm:max-w-xl" showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>New Project</DialogTitle>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <Label className="shrink-0" htmlFor="new-project-folder">
            Folder
          </Label>
          <Input
            id="new-project-folder"
            placeholder="Choose a folder or Workspace file"
            readOnly
            value={folder ?? ''}
          />
          <Button onClick={onChooseFolder} size="sm" variant="outline">
            Choose…
          </Button>
          <Button onClick={onChooseWorkspaceFile} size="sm" variant="outline">
            Workspace file…
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Label className="shrink-0" htmlFor="new-project-name">
            Name
          </Label>
          <Input
            id="new-project-name"
            onChange={event => {
              onNameChange(event.target.value);
            }}
            value={name}
          />
        </div>
        {canEditDirectories ? (
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-sm font-medium">Additional directories</span>
            <span className="text-muted-foreground min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
              {directories.length === 0 ? 'None' : directories.join(', ')}
            </span>
            <Button onClick={onEditDirectories} size="sm" variant="outline">
              Edit…
            </Button>
          </div>
        ) : null}
        {refusal === undefined ? null : (
          <Alert className="flex items-center justify-between gap-2" variant="warning">
            <span>{refusal.message}</span>
            {refusal.archived ? (
              <Button onClick={onUnarchive} size="sm" variant="ghost">
                Unarchive
              </Button>
            ) : null}
          </Alert>
        )}
      </div>
      <DialogFooter>
        <Button onClick={onClose} variant="outline">
          Cancel
        </Button>
        <Button disabled={busy || folder === undefined || name.trim() === ''} onClick={onCreate}>
          Create
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);
