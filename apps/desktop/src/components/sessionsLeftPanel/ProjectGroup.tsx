import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { Project, UnifiedHistoryEntry } from '@lib/ui';
import {
  AdditionalDirectoriesDialog,
  archiveProjectAtomFn,
  ensureVirtualSessionAtomFn,
  FieldLabel,
  LucideMuiIcon,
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
import Accordion from '@mui/material/Accordion';
import AccordionDetails from '@mui/material/AccordionDetails';
import AccordionSummary from '@mui/material/AccordionSummary';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import {
  Archive,
  ArchiveRestore,
  Download,
  Ellipsis,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  SquarePen,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';

/** Rows a Project cwd group shows before its Show more box. */
const CWD_GROUP_ROW_LIMIT = 10;

export type ProjectGroupData = {
  readonly project: Project;
  readonly sessions: readonly UnifiedHistoryEntry[];
};

/** A Project's Session History accordion: `⋯` menu (Rename, Pin, Additional directories, Import, Archive), "+" and its Tracked sessions. */
export const ProjectGroup: FC<{
  readonly expansion: { readonly expanded: boolean; readonly onChange: (event: unknown, expanded: boolean) => void };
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
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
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
      <Accordion {...expansion} sx={{ bgcolor: 'transparent', borderBottom: 0, opacity: archived ? 0.6 : 1 }}>
        <AccordionSummary
          sx={{
            '&:hover': { bgcolor: 'action.hover' },
            '& .header-action': { opacity: menuAnchor === null ? 0 : 1 },
            '&:hover .header-action, &:focus-within .header-action': { opacity: 1 },
            '& .folder-open': { display: 'none' },
            '&.Mui-expanded .folder-closed': { display: 'none' },
            '&.Mui-expanded .folder-open': { display: 'inline-flex' },
            '& .MuiAccordionSummary-content': { alignItems: 'center', gap: 0.75, m: 0, width: '100%' },
            fontSize: 12,
            fontWeight: 600,
            minHeight: 0,
            pl: 2,
            pr: 1.375,
            py: 1,
          }}
        >
          <LucideMuiIcon className="folder-closed" icon={Folder} sx={{ flexShrink: 0, fontSize: 14 }} />
          <LucideMuiIcon className="folder-open" icon={FolderOpen} sx={{ flexShrink: 0, fontSize: 14 }} />
          {pinned ? <LucideMuiIcon icon={Pin} sx={{ flexShrink: 0, fontSize: '0.9rem' }} /> : null}
          <Tooltip title={[projectPath(project), ...project.additionalDirectories].join('\n')}>
            <Box component="span" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', whiteSpace: 'normal' }}>
              {label}
              {disambiguation === undefined ? null : (
                <Typography color="text.secondary" component="span" sx={{ display: 'block' }} variant="caption">
                  {disambiguation}
                </Typography>
              )}
              {archived ? (
                <Typography color="text.secondary" component="span" sx={{ display: 'block' }} variant="caption">
                  Archived
                </Typography>
              ) : null}
              {error === undefined ? null : (
                <Typography
                  color="error"
                  component="span"
                  sx={{ alignItems: 'center', display: 'flex', gap: 0.5 }}
                  variant="caption"
                >
                  <LucideMuiIcon icon={TriangleAlert} sx={{ fontSize: 12 }} />
                  {error}
                </Typography>
              )}
            </Box>
          </Tooltip>
          <IconButton
            aria-label={`Project actions for ${label}`}
            className="header-action"
            component="span"
            onClick={event => {
              event.stopPropagation();
              setMenuAnchor(event.currentTarget);
            }}
            size="small"
            sx={{ flexShrink: 0 }}
          >
            <LucideMuiIcon fontSize="small" icon={Ellipsis} />
          </IconButton>
          <IconButton
            aria-label={`Create session in ${label}`}
            className="header-action"
            component="span"
            disabled={error !== undefined || archived}
            edge="end"
            onClick={event => {
              event.stopPropagation();
              ensureVirtualSession({ patchCwdIfSelectedVirtual: true, project: projectId }).catch(onClientError);
            }}
            size="small"
            sx={{ flexShrink: 0 }}
          >
            <LucideMuiIcon fontSize="small" icon={SquarePen} />
          </IconButton>
        </AccordionSummary>
        <AccordionDetails sx={{ pl: 2, pr: 0, py: 0 }}>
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
            <Box sx={{ display: 'flex', justifyContent: 'center', mb: 1, mr: 2, mt: 0.5 }}>
              <Button onClick={onToggleShowMore} size="small" variant="outlined">
                {showAllRows ? 'Show less' : `Show more (${overflowCount})`}
              </Button>
            </Box>
          ) : null}
        </AccordionDetails>
      </Accordion>
      <Menu
        anchorEl={menuAnchor}
        onClose={() => {
          setMenuAnchor(null);
        }}
        open={menuAnchor !== null}
      >
        {error === undefined ? null : (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              reload(projectId).catch(onClientError);
            }}
          >
            <ListItemIcon sx={{ color: 'inherit', minWidth: 32 }}>
              <LucideMuiIcon fontSize="small" icon={RefreshCw} />
            </ListItemIcon>
            Reload workspace file
          </MenuItem>
        )}
        {error === undefined ? null : (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              runRepick();
            }}
          >
            <ListItemIcon sx={{ color: 'inherit', minWidth: 32 }}>
              <LucideMuiIcon fontSize="small" icon={FolderSearch} />
            </ListItemIcon>
            Re-pick workspace file…
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            setMenuAnchor(null);
            setRenaming(project.name);
          }}
        >
          <ListItemIcon sx={{ color: 'inherit', minWidth: 32 }}>
            <LucideMuiIcon fontSize="small" icon={Pencil} />
          </ListItemIcon>
          Rename…
        </MenuItem>
        <MenuItem
          onClick={() => {
            setMenuAnchor(null);
            (pinned ? unpinProject : pinProject)(projectId).catch(onClientError);
          }}
        >
          <ListItemIcon sx={{ color: 'inherit', minWidth: 32 }}>
            <LucideMuiIcon fontSize="small" icon={pinned ? PinOff : Pin} />
          </ListItemIcon>
          {pinned ? 'Unpin' : 'Pin'}
        </MenuItem>
        {project.kind === 'workspace' ? null : (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              setEditingDirectories(true);
            }}
          >
            <ListItemIcon sx={{ color: 'inherit', minWidth: 32 }}>
              <LucideMuiIcon fontSize="small" icon={FolderPlus} />
            </ListItemIcon>
            Additional directories…
          </MenuItem>
        )}
        <MenuItem
          disabled={error !== undefined || archived}
          onClick={() => {
            setMenuAnchor(null);
            onImport(projectId);
          }}
        >
          <ListItemIcon sx={{ color: 'inherit', minWidth: 32 }}>
            <LucideMuiIcon fontSize="small" icon={Download} />
          </ListItemIcon>
          Import
        </MenuItem>
        {archived ? (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              unarchiveProject(projectId).catch(onClientError);
            }}
          >
            <ListItemIcon sx={{ color: 'inherit', minWidth: 32 }}>
              <LucideMuiIcon fontSize="small" icon={ArchiveRestore} />
            </ListItemIcon>
            Unarchive
          </MenuItem>
        ) : (
          <MenuItem
            onClick={() => {
              setMenuAnchor(null);
              if (activeSessions.length === 0) {
                runArchive();
              } else {
                setConfirmingArchive(true);
              }
            }}
            sx={{ color: 'error.main' }}
          >
            <ListItemIcon sx={{ color: 'inherit', minWidth: 32 }}>
              <LucideMuiIcon fontSize="small" icon={Archive} />
            </ListItemIcon>
            Archive
          </MenuItem>
        )}
      </Menu>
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
      {renaming === undefined ? null : (
        <Dialog
          fullWidth
          maxWidth="xs"
          onClose={() => {
            setRenaming(undefined);
          }}
          open
        >
          <DialogTitle>Rename Project</DialogTitle>
          <DialogContent>
            <FieldLabel fullWidth htmlFor={`rename-project-${projectId}`} label="Name">
              <TextField
                autoFocus
                fullWidth
                id={`rename-project-${projectId}`}
                onChange={event => {
                  setRenaming(event.target.value);
                }}
                size="small"
                value={renaming}
              />
            </FieldLabel>
          </DialogContent>
          <DialogActions>
            <Button
              onClick={() => {
                setRenaming(undefined);
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={renaming.trim() === ''}
              onClick={() => {
                renameProject({ name: renaming, projectId }).catch(onClientError);
                setRenaming(undefined);
              }}
              variant="contained"
            >
              Rename
            </Button>
          </DialogActions>
        </Dialog>
      )}
      <Dialog
        onClose={() => {
          setConfirmingArchive(false);
        }}
        open={confirmingArchive}
      >
        <DialogTitle>Archive {label}?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            This will stop and close {activeSessions.length} active{' '}
            {activeSessions.length === 1 ? 'session' : 'sessions'}. Sessions are not deleted, and unarchiving the
            Project brings them back to Session History.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setConfirmingArchive(false);
            }}
          >
            Cancel
          </Button>
          <Button
            color="error"
            onClick={() => {
              setConfirmingArchive(false);
              runArchive();
            }}
            variant="contained"
          >
            Archive
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};
