import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { Project, UnifiedHistoryEntry } from '@lib/ui';
import {
  AdditionalDirectoriesDialog,
  archiveProjectAtomFn,
  ensureVirtualSessionAtomFn,
  NavSection,
  pickWorkspaceFile,
  pinProjectAtomFn,
  projectDisplayAtom,
  projectMembershipAtom,
  projectPath,
  reloadProjectAtomFn,
  renameProjectAtomFn,
  repickProjectAtomFn,
  sessionEntryKey,
  SessionHistoryRow,
  setProjectDirectoriesAtomFn,
  unarchiveProjectAtomFn,
  unpinProjectAtomFn,
  useHandoffRows,
} from '@lib/ui';
import { hostRunPromise } from '@lib/ui/host-runtime';
import { Button } from '@lib/ui/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@lib/ui/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@lib/ui/ui/dropdown-menu';
import { Input } from '@lib/ui/ui/input';
import { Label } from '@lib/ui/ui/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@lib/ui/ui/tooltip';
import {
  Archive,
  ArchiveRestore,
  Download,
  Ellipsis,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  FolderSync,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  SquarePen,
  TriangleAlert,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type { FC } from 'react';

import { RelocateProjectDialog } from './SessionMoveDialogs.tsx';

/** Rows a Project cwd group shows before its Show more box. */
const CWD_GROUP_ROW_LIMIT = 10;

export type ProjectGroupData = {
  readonly project: Project;
  readonly sessions: readonly UnifiedHistoryEntry[];
};

/** A Project's Session History section: `⋯` menu (Rename, Pin, Additional directories, Import, Archive), "+" and its Tracked sessions. */
export const ProjectGroup: FC<{
  readonly expansion: { readonly expanded: boolean; readonly onChange: (expanded: boolean) => void };
  readonly group: ProjectGroupData;
  readonly onClientError: (error: unknown) => void;
  readonly onImport: (projectId: string) => void;
  readonly onDeleteRequest: (entry: UnifiedHistoryEntry) => void;
  readonly onToggleShowMore: () => void;
  readonly rowSelection: (
    entry: UnifiedHistoryEntry,
  ) => { readonly checked: boolean; readonly onToggle: () => void } | undefined;
  readonly selectedSessionId: string | undefined;
  readonly showAllRows: boolean;
}> = ({
  expansion,
  group,
  onClientError,
  onDeleteRequest,
  onImport,
  onToggleShowMore,
  rowSelection,
  selectedSessionId,
  showAllRows,
}) => {
  const { project } = group;
  const projectId = project.id;
  const archived = project.archivedAt !== null;
  const pinned = project.pinnedAt !== null;
  const { caption: disambiguation, error, label } = useAtomValue(projectDisplayAtom(projectId));
  const { activeSessions } = useAtomValue(projectMembershipAtom(projectId));
  const ensureVirtualSession = useAtomSet(ensureVirtualSessionAtomFn, { mode: 'promise' });
  const archiveProject = useAtomSet(archiveProjectAtomFn, { mode: 'promise' });
  const unarchiveProject = useAtomSet(unarchiveProjectAtomFn, { mode: 'promise' });
  const pinProject = useAtomSet(pinProjectAtomFn, { mode: 'promise' });
  const unpinProject = useAtomSet(unpinProjectAtomFn, { mode: 'promise' });
  const renameProject = useAtomSet(renameProjectAtomFn, { mode: 'promise' });
  const setDirectories = useAtomSet(setProjectDirectoriesAtomFn, { mode: 'promise' });
  const [editingDirectories, setEditingDirectories] = useState(false);
  const [renaming, setRenaming] = useState<string | undefined>();
  const reload = useAtomSet(reloadProjectAtomFn, { mode: 'promise' });
  const repick = useAtomSet(repickProjectAtomFn, { mode: 'promise' });
  const [menuOpen, setMenuOpen] = useState(false);
  // Items that open a dialog run it once the menu has closed, and the menu then leaves focus to that dialog.
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const returnFocus = useRef(true);
  const closeThen = (action: () => void) => () => {
    afterClose.current = action;
    returnFocus.current = false;
  };
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const [relocating, setRelocating] = useState(false);
  const rows = useHandoffRows(group.sessions);
  const overflowCount = rows.length - CWD_GROUP_ROW_LIMIT;

  const runArchive = () => {
    archiveProject(projectId).catch(onClientError);
  };

  /** Re-pick for an errored Workspace project: the chosen file replaces this Project, keeping its sessions. */
  const runRepick = () => {
    hostRunPromise(pickWorkspaceFile)
      .then(async picked => {
        if (picked !== undefined) {
          await repick({ projectId, to: picked });
        }
      })
      .catch(onClientError);
  };

  return (
    <>
      <NavSection
        actions={
          <>
            <DropdownMenu
              onOpenChange={open => {
                setMenuOpen(open);
                if (open) {
                  afterClose.current = undefined;
                  returnFocus.current = true;
                }
              }}
              onOpenChangeComplete={open => {
                if (open) return;
                const action = afterClose.current;
                afterClose.current = undefined;
                action?.();
              }}
              open={menuOpen}
            >
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label={`Project actions for ${label}`}
                    className="shrink-0"
                    size="icon-xs"
                    variant="ghost"
                  />
                }
              >
                <Ellipsis aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" finalFocus={() => returnFocus.current}>
                {error === undefined ? null : (
                  <DropdownMenuItem
                    onClick={() => {
                      reload(projectId).catch(onClientError);
                    }}
                  >
                    <RefreshCw aria-hidden />
                    Reload workspace file
                  </DropdownMenuItem>
                )}
                {error === undefined ? null : (
                  <DropdownMenuItem onClick={runRepick}>
                    <FolderSearch aria-hidden />
                    Re-pick workspace file…
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onClick={closeThen(() => {
                    setRenaming(project.name);
                  })}
                >
                  <Pencil aria-hidden />
                  Rename…
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    (pinned ? unpinProject : pinProject)(projectId).catch(onClientError);
                  }}
                >
                  {pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
                  {pinned ? 'Unpin' : 'Pin'}
                </DropdownMenuItem>
                {project.kind === 'workspace' ? null : (
                  <DropdownMenuItem
                    onClick={closeThen(() => {
                      setRelocating(true);
                    })}
                  >
                    <FolderSync aria-hidden />
                    Relocate Project…
                  </DropdownMenuItem>
                )}
                {project.kind === 'workspace' ? null : (
                  <DropdownMenuItem
                    onClick={closeThen(() => {
                      setEditingDirectories(true);
                    })}
                  >
                    <FolderPlus aria-hidden />
                    Additional directories…
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={error !== undefined || archived}
                  onClick={() => {
                    onImport(projectId);
                  }}
                >
                  <Download aria-hidden />
                  Import
                </DropdownMenuItem>
                {archived ? (
                  <DropdownMenuItem
                    onClick={() => {
                      unarchiveProject(projectId).catch(onClientError);
                    }}
                  >
                    <ArchiveRestore aria-hidden />
                    Unarchive
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onClick={
                      activeSessions.length === 0
                        ? runArchive
                        : closeThen(() => {
                            setConfirmingArchive(true);
                          })
                    }
                    variant="destructive"
                  >
                    <Archive aria-hidden />
                    Archive
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              aria-label={`Create session in ${label}`}
              className="shrink-0"
              disabled={error !== undefined || archived}
              onClick={() => {
                ensureVirtualSession({ patchCwdIfSelectedVirtual: true, project: projectId }).catch(onClientError);
              }}
              size="icon-xs"
              variant="ghost"
            >
              <SquarePen aria-hidden />
            </Button>
          </>
        }
        actionsPinned={menuOpen}
        dimmed={archived}
        expanded={expansion.expanded}
        heading={
          <Tooltip>
            <TooltipTrigger render={<span className="block" />}>
              {label}
              {disambiguation === undefined ? null : (
                <span className="block text-xs font-normal text-muted-foreground">{disambiguation}</span>
              )}
              {archived ? <span className="block text-xs font-normal text-muted-foreground">Archived</span> : null}
              {error === undefined ? null : (
                <span className="flex items-center gap-1 text-xs font-normal text-destructive">
                  <TriangleAlert aria-hidden className="size-3" />
                  {error}
                </span>
              )}
            </TooltipTrigger>
            <TooltipContent className="whitespace-pre-line" side="right">
              {[projectPath(project), ...project.additionalDirectories].join('\n')}
            </TooltipContent>
          </Tooltip>
        }
        icon={
          <>
            {expansion.expanded ? <FolderOpen className="size-3.5" /> : <Folder className="size-3.5" />}
            {pinned ? <Pin className="ml-1.5 size-3.5" /> : null}
          </>
        }
        onExpandedChange={expansion.onChange}
      >
        {(showAllRows ? rows : rows.slice(0, CWD_GROUP_ROW_LIMIT)).map(({ caption, depth, entry }) => (
          <SessionHistoryRow
            caption={caption}
            depth={depth}
            entry={entry}
            key={sessionEntryKey(entry)}
            onClientError={onClientError}
            onDeleteRequest={onDeleteRequest}
            selected={selectedSessionId === entry.sessionId}
            selection={rowSelection(entry)}
          />
        ))}
        {overflowCount > 0 ? (
          <div className="mt-1 mr-4 mb-2 flex justify-center">
            <Button onClick={onToggleShowMore} size="sm" variant="outline">
              {showAllRows ? 'Show less' : `Show more (${overflowCount})`}
            </Button>
          </div>
        ) : null}
      </NavSection>
      {relocating ? (
        <RelocateProjectDialog
          onClose={() => {
            setRelocating(false);
          }}
          project={project}
        />
      ) : null}
      {editingDirectories ? (
        <AdditionalDirectoriesDialog
          description={`New sessions in ${label} start with these directories as well. Sessions that already exist keep theirs.`}
          initial={project.additionalDirectories}
          onClose={() => {
            setEditingDirectories(false);
          }}
          onSave={directories => {
            setDirectories({ directories, projectId }).catch(onClientError);
          }}
          title={`Additional directories for ${label}`}
        />
      ) : null}
      <Dialog
        onOpenChange={open => {
          if (!open) setRenaming(undefined);
        }}
        open={renaming !== undefined}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Rename Project</DialogTitle>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <Label htmlFor={`rename-project-${projectId}`}>Name</Label>
            <Input
              autoFocus
              id={`rename-project-${projectId}`}
              onChange={event => {
                setRenaming(event.target.value);
              }}
              value={renaming ?? ''}
            />
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                setRenaming(undefined);
              }}
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              disabled={(renaming ?? '').trim() === ''}
              onClick={() => {
                if (renaming === undefined) return;
                renameProject({ name: renaming, projectId }).catch(onClientError);
                setRenaming(undefined);
              }}
            >
              Rename
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog onOpenChange={setConfirmingArchive} open={confirmingArchive}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Archive {label}?</DialogTitle>
            <DialogDescription>
              This will stop and close {activeSessions.length} active{' '}
              {activeSessions.length === 1 ? 'session' : 'sessions'}. Sessions are not deleted, and unarchiving the
              Project brings them back to Session History.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => {
                setConfirmingArchive(false);
              }}
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirmingArchive(false);
                runArchive();
              }}
              variant="destructive"
            >
              Archive
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
