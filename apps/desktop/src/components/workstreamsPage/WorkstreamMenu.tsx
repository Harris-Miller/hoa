import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { Workstream } from '@lib/ui';
import {
  adoptSessionAtomFn,
  cwdCaption,
  deleteWorkstreamAtomFn,
  LucideMuiIcon,
  pickerProjectsAtom,
  projectLabelWithCaption,
  sessionEntryKey,
  setWorkstreamArchivedAtomFn,
  startSessionInWorkstreamAtomFn,
  startSessionInWorkstreamDefaultAtomFn,
  useDirectoryPicker,
  visibleListedSessionHistoryAtom,
} from '@lib/ui';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';

import { WorkstreamDefaultDialog } from './WorkstreamDefaultDialog.tsx';

type Submenu = 'adopt' | 'new';

export const WorkstreamMenu: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly onEdit: () => void;
  readonly ws: Workstream;
}> = ({ onClientError, onEdit, ws }) => {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [sub, setSub] = useState<{ readonly anchor: HTMLElement; readonly kind: Submenu } | null>(null);
  const [defaultDialog, setDefaultDialog] = useState(false);
  const [picking, setPicking] = useState(false);
  const renderPicker = useDirectoryPicker();
  const projects = useAtomValue(pickerProjectsAtom);
  const adoptable = useAtomValue(visibleListedSessionHistoryAtom);
  const startSession = useAtomSet(startSessionInWorkstreamAtomFn, { mode: 'promise' });
  const startDefault = useAtomSet(startSessionInWorkstreamDefaultAtomFn, { mode: 'promise' });
  const adopt = useAtomSet(adoptSessionAtomFn, { mode: 'promise' });
  const setArchived = useAtomSet(setWorkstreamArchivedAtomFn, { mode: 'promise' });
  const deleteWorkstream = useAtomSet(deleteWorkstreamAtomFn, { mode: 'promise' });
  const close = () => {
    setAnchor(null);
    setSub(null);
  };
  const run = (action: Promise<unknown>) => {
    close();
    action.catch(onClientError);
  };
  return (
    <>
      <IconButton
        aria-label="Workstream actions"
        onClick={event => {
          event.stopPropagation();
          setAnchor(event.currentTarget);
        }}
        size="small"
      >
        <LucideMuiIcon fontSize="small" icon={Ellipsis} />
      </IconButton>
      <Menu anchorEl={anchor} onClose={close} open={anchor !== null}>
        <MenuItem
          onClick={() => {
            close();
            onEdit();
          }}
        >
          Edit…
        </MenuItem>
        <MenuItem
          // Nothing to set: no Project to prefill, no directory picker (VS Code), and no default to change or clear.
          disabled={projects.length === 0 && renderPicker === undefined && ws.defaultCwd === null}
          onClick={() => {
            close();
            setDefaultDialog(true);
          }}
        >
          Default folders…
        </MenuItem>
        {ws.defaultCwd === null ? null : (
          <MenuItem
            disabled={ws.archived}
            onClick={() => {
              run(startDefault(ws.id));
            }}
            title={ws.defaultCwd}
          >
            New session
          </MenuItem>
        )}
        <MenuItem
          disabled={ws.archived || (projects.length === 0 && renderPicker === undefined)}
          onClick={event => {
            setSub({ anchor: event.currentTarget, kind: 'new' });
          }}
        >
          New session in ›
        </MenuItem>
        <MenuItem
          disabled={ws.archived || adoptable.length === 0}
          onClick={event => {
            setSub({ anchor: event.currentTarget, kind: 'adopt' });
          }}
        >
          Adopt a session from the Sessions Page ›
        </MenuItem>
        <MenuItem
          onClick={() => {
            run(setArchived({ archived: !ws.archived, id: ws.id }));
          }}
        >
          {ws.archived ? 'Unarchive Workstream (and its sessions)' : 'Archive Workstream (and its sessions)'}
        </MenuItem>
        <MenuItem
          onClick={() => {
            run(deleteWorkstream(ws.id));
          }}
        >
          Delete Workstream (sessions return to the Sessions Page)
        </MenuItem>
      </Menu>
      <Menu
        anchorEl={sub?.anchor}
        anchorOrigin={{ horizontal: 'right', vertical: 'top' }}
        onClose={close}
        open={sub !== null}
      >
        {sub?.kind === 'new'
          ? [
              ...projects.map(project => (
                <MenuItem
                  key={project.id}
                  disabled={project.archivedAt !== null}
                  onClick={() => {
                    run(startSession({ target: { _tag: 'project', project: project.id }, workstreamId: ws.id }));
                  }}
                >
                  {projectLabelWithCaption(project, projects)}
                </MenuItem>
              )),
              renderPicker === undefined ? null : (
                <MenuItem
                  key="choose-directory"
                  onClick={() => {
                    close();
                    setPicking(true);
                  }}
                >
                  Choose a directory…
                </MenuItem>
              ),
            ]
          : adoptable.map(entry => (
              <MenuItem
                key={sessionEntryKey(entry)}
                onClick={() => {
                  run(
                    adopt({
                      session: { launchTarget: entry.launchTarget, sessionId: entry.sessionId },
                      workstreamId: ws.id,
                    }),
                  );
                }}
              >
                <Stack>
                  <Typography variant="body2">{entry.title ?? 'New Session'}</Typography>
                  <Typography color="text.secondary" variant="caption">
                    {cwdCaption(entry.cwd)}
                  </Typography>
                </Stack>
              </MenuItem>
            ))}
      </Menu>
      {defaultDialog ? (
        <WorkstreamDefaultDialog
          onClientError={onClientError}
          onClose={() => {
            setDefaultDialog(false);
          }}
          ws={ws}
        />
      ) : null}
      {picking && renderPicker !== undefined
        ? renderPicker({
            onClose: () => {
              setPicking(false);
            },
            onSelect: directory => {
              startSession({
                target: { _tag: 'directory', additionalDirectories: [], cwd: directory },
                workstreamId: ws.id,
              }).catch(onClientError);
            },
          })
        : null}
    </>
  );
};
