import { useAtomSet } from '@effect/atom-react';
import {
  Archive,
  ArchiveRestore,
  Ellipsis,
  FolderTree,
  Moon,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  Undo2,
  Unlink,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type { FC, SyntheticEvent } from 'react';

import { Button } from '#ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

import { orphanSessionAtomFn, restoreSessionCwdAtomFn } from '../../atoms/boundHarnessAtoms.ts';
import type { UnifiedHistoryEntry } from '../../host/acpSessionBootstrap.ts';
import { noopClientError } from './noopClientError.ts';
import { SessionDirectoriesDialog } from './SessionDirectoriesDialog.tsx';
import { useSessionActions } from './useSessionActions.ts';

// React events bubble through portals: keep menu clicks/keys from reaching an enclosing activate handler.
const stopPropagation = (event: SyntheticEvent) => {
  event.stopPropagation();
};

/** On an archived entry: Unarchive (then opens it), Pin/Unpin and Delete only (Codex rejects renaming archived sessions). */
export const SessionActionsMenu: FC<{
  readonly entry: UnifiedHistoryEntry;
  readonly onBeforeAction?: () => void;
  readonly omitPin?: boolean;
  readonly onInteractionChange?: (active: boolean) => void;
  readonly onClientError?: (error: unknown) => void;
  readonly onDeleteRequest: (entry: UnifiedHistoryEntry) => void;
  readonly onRenameRequest?: () => void;
  /** Present when the row sits in a Workstream: adds Unlink and, once the Workstream is archived, disables Archive. */
  readonly workstream?: { readonly archived: boolean };
}> = ({
  omitPin = false,
  onBeforeAction,
  onInteractionChange,
  entry,
  onClientError = noopClientError,
  onDeleteRequest,
  onRenameRequest,
  workstream,
}) => {
  const orphan = useAtomSet(orphanSessionAtomFn, { mode: 'promise' });
  const restoreCwd = useAtomSet(restoreSessionCwdAtomFn, { mode: 'promise' });
  const actions = useSessionActions({ canRename: onRenameRequest !== undefined, entry, onBeforeAction, onClientError });
  const [open, setOpen] = useState(false);
  const [directoriesOpen, setDirectoriesOpen] = useState(false);

  // Items that move focus elsewhere (the rename input, a dialog) run once the menu has fully closed, and the menu then
  // does not return focus to its trigger, which would take it back from the input or the dialog.
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const returnFocus = useRef(true);
  const closeThen = (action: () => void) => () => {
    afterClose.current = action;
    returnFocus.current = false;
  };

  return (
    <>
      <DropdownMenu
        onOpenChange={next => {
          setOpen(next);
          if (next) {
            afterClose.current = undefined;
            returnFocus.current = true;
            onInteractionChange?.(true);
          }
        }}
        onOpenChangeComplete={next => {
          if (next) return;
          const action = afterClose.current;
          afterClose.current = undefined;
          action?.();
          onInteractionChange?.(false);
        }}
        open={open}
      >
        <DropdownMenuTrigger
          onClick={stopPropagation}
          onKeyDown={stopPropagation}
          render={<Button aria-label="Session actions" className="shrink-0" size="icon-xs" variant="ghost" />}
        >
          <Ellipsis aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          finalFocus={() => returnFocus.current}
          onClick={stopPropagation}
          onKeyDown={stopPropagation}
        >
          {actions.unarchive === undefined ? null : (
            <DropdownMenuItem
              disabled={actions.unarchive.disabled || workstream?.archived === true}
              onClick={actions.runUnarchive}
            >
              <ArchiveRestore aria-hidden />
              Unarchive
            </DropdownMenuItem>
          )}
          {omitPin ? null : (
            <DropdownMenuItem disabled={actions.pin.disabled} onClick={actions.runPin}>
              {actions.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
              {actions.pinned ? 'Unpin' : 'Pin'}
            </DropdownMenuItem>
          )}
          {actions.rename === undefined ? null : (
            <DropdownMenuItem
              disabled={actions.rename.disabled}
              onClick={closeThen(() => {
                onRenameRequest?.();
              })}
            >
              <Pencil aria-hidden />
              Rename
            </DropdownMenuItem>
          )}
          {actions.deactivate === undefined ? null : (
            <DropdownMenuItem disabled={actions.deactivate.disabled} onClick={actions.runDeactivate}>
              <Moon aria-hidden />
              Snooze
            </DropdownMenuItem>
          )}
          {actions.archive === undefined ? null : (
            <DropdownMenuItem
              disabled={actions.archive.disabled || workstream?.archived === true}
              onClick={actions.runArchive}
            >
              <Archive aria-hidden />
              Archive
            </DropdownMenuItem>
          )}
          {workstream === undefined ? null : (
            <Tooltip>
              <TooltipTrigger render={<span className="block" />}>
                <DropdownMenuItem
                  disabled={entry.projectId === undefined}
                  onClick={() => {
                    orphan({ launchTarget: entry.launchTarget, sessionId: entry.sessionId }).catch(onClientError);
                  }}
                >
                  <Unlink aria-hidden />
                  Unlink
                </DropdownMenuItem>
              </TooltipTrigger>
              <TooltipContent side="right">
                {entry.projectId === undefined
                  ? 'This session has no Project, so it cannot return to the Sessions Page'
                  : 'Move back to the Sessions Page'}
              </TooltipContent>
            </Tooltip>
          )}
          <DropdownMenuItem
            onClick={closeThen(() => {
              setDirectoriesOpen(true);
            })}
          >
            <FolderTree aria-hidden />
            Directories…
          </DropdownMenuItem>
          {entry.reopenCwd === undefined ? null : (
            <DropdownMenuItem
              onClick={() => {
                restoreCwd({ launchTarget: entry.launchTarget, sessionId: entry.sessionId }).catch(onClientError);
              }}
            >
              <Undo2 aria-hidden />
              Restore original folder
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={actions.delete.disabled}
            onClick={closeThen(() => {
              onDeleteRequest(entry);
            })}
            variant="destructive"
          >
            <Trash2 aria-hidden />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {directoriesOpen ? (
        // The dialog and its directory picker are portals, but React events still bubble to the activatable row.
        <span className="contents" onClick={stopPropagation} onKeyDown={stopPropagation} role="presentation">
          <SessionDirectoriesDialog
            entry={entry}
            onClientError={onClientError}
            onClose={() => {
              setDirectoriesOpen(false);
            }}
          />
        </span>
      ) : null}
    </>
  );
};
