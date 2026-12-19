import { useAtomSet, useAtomValue } from '@effect/atom-react';
import {
  extraFoldersIgnoredAtom,
  pickerProjectsAtom,
  projectCaption,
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@lib/ui/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@lib/ui/ui/tooltip';
import { FolderOpen } from 'lucide-react';
import type { FC } from 'react';

/** Desktop Session cwd strip (tucked by SessionChatBody aboveComposer). Clickable only for Virtual. */
export const SessionCwdStrip: FC<{ readonly onClientError: (error: unknown) => void }> = ({ onClientError }) => {
  const selected = useAtomValue(selectedAtom);
  const selectedSession = useAtomValue(selectedSessionAtom);
  const selectedProjectId = useAtomValue(selectedSessionProjectIdAtom);
  const virtual = useAtomValue(virtualSessionAtom);
  const inFlight = useAtomValue(virtualMaterializingAtom);
  const extraFoldersIgnored = useAtomValue(extraFoldersIgnoredAtom);
  const projects = useAtomValue(pickerProjectsAtom);
  const selectProject = useAtomSet(selectVirtualProjectAtomFn, { mode: 'promise' });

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
      : projectOfRecord(projects, { ...record, cwd, projectId: isVirtual ? virtual?.projectId : selectedProjectId });
  const label = cwd === undefined ? 'Choose Project' : current === undefined ? cwd : projectLabel(current);
  const canPick = isVirtual && !inFlight;

  const strip = (
    <>
      <FolderOpen aria-hidden className="size-3.5" />
      <span>{label}</span>
      {extraFoldersIgnored ? (
        <Tooltip>
          <TooltipTrigger render={<span className="text-xs text-warning-foreground" />}>
            additional directories ignored
          </TooltipTrigger>
          <TooltipContent>
            This agent does not support additional directories, so only the first folder is used.
          </TooltipContent>
        </Tooltip>
      ) : null}
    </>
  );

  return (
    <>
      {canPick ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- Base UI fills the trigger's children.
              <button
                className="inline-flex cursor-pointer items-center gap-1.5 border-none bg-transparent p-0 text-xs hover:text-foreground"
                type="button"
              />
            }
          >
            {strip}
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {projects.map(project => (
              <DropdownMenuItem
                className={project.id === current?.id ? 'bg-accent' : undefined}
                disabled={project.archivedAt !== null}
                key={project.id}
                onClick={() => {
                  selectProject(project.id).catch(onClientError);
                }}
              >
                <span className="flex flex-col">
                  <span>{projectLabel(project)}</span>
                  <span className="text-muted-foreground">{projectCaption(project, projects)}</span>
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <div className={`inline-flex items-center gap-1.5 text-xs ${isVirtual && inFlight ? 'opacity-50' : ''}`}>
          {strip}
        </div>
      )}
      {isVirtual ? (
        <VirtualDirectoriesButton onClientError={onClientError} />
      ) : (
        <SessionDirectoriesButton onClientError={onClientError} />
      )}
    </>
  );
};
