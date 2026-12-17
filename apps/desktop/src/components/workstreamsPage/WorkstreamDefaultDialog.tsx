import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { Workstream } from '@lib/ui';
import {
  directoryBasename,
  pickerProjectsAtom,
  projectDefaultAtomFn,
  projectLabelWithCaption,
  setWorkstreamDefaultAtomFn,
  useDirectoryPicker,
} from '@lib/ui';
import { Button } from '@lib/ui/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@lib/ui/ui/dialog';
import { Label } from '@lib/ui/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@lib/ui/ui/select';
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
      <Dialog
        onOpenChange={open => {
          if (!open) onClose();
        }}
        // False while a nested host picker is up, so Base UI's focus trap does not fight it.
        open={picking === undefined}
      >
        <DialogContent className="sm:max-w-xl" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Default folders for {ws.name}</DialogTitle>
            <DialogDescription>
              New sessions in this Workstream start here. It is a copy of these folders, not a link to a Project, and it
              never changes sessions that already exist.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1 text-sm">
            {projects.length === 0 ? null : (
              <div className="mb-2 flex flex-col gap-2">
                <Label htmlFor="workstream-default-project">Prefill from a Project</Label>
                <Select
                  items={projects.map(project => ({
                    label: projectLabelWithCaption(project, projects),
                    value: project.id,
                  }))}
                  onValueChange={value => {
                    if (value === null) return;
                    const pick = latestPick.current;
                    resolveProject(value)
                      .then(resolved => {
                        if (pick !== latestPick.current) return;
                        setCwd(resolved.cwd);
                        setDirectories(resolved.additionalDirectories);
                      })
                      .catch(onClientError);
                  }}
                  value={null}
                >
                  <SelectTrigger className="w-full" id="workstream-default-project">
                    <SelectValue placeholder="Choose a Project…" />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map(project => (
                      <SelectItem key={project.id} value={project.id}>
                        {projectLabelWithCaption(project, projects)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <span className="text-xs text-muted-foreground">Folder (cwd)</span>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate" title={cwd}>
                {cwd ?? 'None'}
              </span>
              {renderPicker === undefined ? null : (
                <Button
                  onClick={() => {
                    setPicking('cwd');
                  }}
                  size="sm"
                  variant="ghost"
                >
                  Choose folder…
                </Button>
              )}
            </div>
            <span className="mt-2 text-xs text-muted-foreground">Additional directories</span>
            {directories.length === 0 ? (
              <span className="text-muted-foreground">None</span>
            ) : (
              directories.map(directory => (
                <div className="flex items-center gap-2" key={directory}>
                  <span className="min-w-0 flex-1 truncate" title={directory}>
                    {directoryBasename(directory)}
                    <span className="ms-2 text-xs text-muted-foreground">{directory}</span>
                  </span>
                  <Button
                    aria-label={`Remove ${directory}`}
                    onClick={() => {
                      setDirectories(current => current.filter(item => item !== directory));
                    }}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <X aria-hidden />
                  </Button>
                </div>
              ))
            )}
            {renderPicker === undefined ? null : (
              <Button
                className="mt-1 self-start"
                onClick={() => {
                  setPicking('directory');
                }}
                size="sm"
                variant="ghost"
              >
                <FolderPlus aria-hidden />
                Add directory…
              </Button>
            )}
          </div>
          <DialogFooter>
            {ws.defaultCwd === null ? null : (
              <Button
                className="me-auto"
                onClick={() => {
                  save(null);
                }}
                variant="ghost"
              >
                Clear default
              </Button>
            )}
            <Button onClick={onClose} variant="outline">
              Cancel
            </Button>
            <Button
              disabled={cwd === undefined}
              onClick={() => {
                if (cwd !== undefined) save({ additionalDirectories: directories.filter(dir => dir !== cwd), cwd });
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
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
