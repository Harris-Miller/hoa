import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { Workstream } from '@lib/ui';
import {
  adoptSessionAtomFn,
  cwdCaption,
  deleteWorkstreamAtomFn,
  effectiveCwdOf,
  pickerProjectsAtom,
  projectLabelWithCaption,
  sessionEntryKey,
  setWorkstreamArchivedAtomFn,
  startSessionInWorkstreamAtomFn,
  startSessionInWorkstreamDefaultAtomFn,
  useDirectoryPicker,
  visibleListedSessionHistoryAtom,
} from '@lib/ui';
import { Button } from '@lib/ui/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@lib/ui/ui/dropdown-menu';
import { Ellipsis } from 'lucide-react';
import { useRef, useState } from 'react';
import type { FC } from 'react';

import { WorkstreamDefaultDialog } from './WorkstreamDefaultDialog.tsx';

export const WorkstreamMenu: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly onEdit: () => void;
  readonly ws: Workstream;
}> = ({ onClientError, onEdit, ws }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  // Items that open a dialog run it once the menu has closed, and the menu then leaves focus to that dialog.
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const returnFocus = useRef(true);
  const closeThen = (action: () => void) => () => {
    afterClose.current = action;
    returnFocus.current = false;
  };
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
  const run = (action: Promise<unknown>) => {
    action.catch(onClientError);
  };
  return (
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
          render={<Button aria-label="Workstream actions" className="shrink-0" size="icon-xs" variant="ghost" />}
        >
          <Ellipsis aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" finalFocus={() => returnFocus.current}>
          <DropdownMenuItem onClick={closeThen(onEdit)}>Edit…</DropdownMenuItem>
          <DropdownMenuItem
            // Nothing to set: no Project to prefill, no directory picker (VS Code), and no default to change or clear.
            disabled={projects.length === 0 && renderPicker === undefined && ws.defaultCwd === null}
            onClick={closeThen(() => {
              setDefaultDialog(true);
            })}
          >
            Default folders…
          </DropdownMenuItem>
          {ws.defaultCwd === null ? null : (
            <DropdownMenuItem
              disabled={ws.archived}
              onClick={() => {
                run(startDefault(ws.id));
              }}
              title={ws.defaultCwd}
            >
              New session
            </DropdownMenuItem>
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={ws.archived || (projects.length === 0 && renderPicker === undefined)}>
              New session in
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {projects.map(project => (
                <DropdownMenuItem
                  disabled={project.archivedAt !== null}
                  key={project.id}
                  onClick={() => {
                    run(startSession({ target: { _tag: 'project', project: project.id }, workstreamId: ws.id }));
                  }}
                >
                  {projectLabelWithCaption(project, projects)}
                </DropdownMenuItem>
              ))}
              {renderPicker === undefined ? null : (
                <DropdownMenuItem
                  onClick={closeThen(() => {
                    setPicking(true);
                  })}
                >
                  Choose a directory…
                </DropdownMenuItem>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={ws.archived || adoptable.length === 0}>
              Adopt a session from the Sessions Page
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {adoptable.map(entry => (
                <DropdownMenuItem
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
                  <div className="flex flex-col">
                    <span>{entry.title ?? 'New Session'}</span>
                    <span className="text-xs text-muted-foreground">{cwdCaption(effectiveCwdOf(entry))}</span>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem
            onClick={() => {
              run(setArchived({ archived: !ws.archived, id: ws.id }));
            }}
          >
            {ws.archived ? 'Unarchive Workstream (and its sessions)' : 'Archive Workstream (and its sessions)'}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              run(deleteWorkstream(ws.id));
            }}
            variant="destructive"
          >
            Delete Workstream (sessions return to the Sessions Page)
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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
