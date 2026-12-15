import { useAtomSet } from '@effect/atom-react';
import { Archive, ArchiveRestore, Ellipsis, FolderTree, Moon, Pencil, Pin, PinOff, Trash2, Unlink } from 'lucide-react';
import { useRef, useState } from 'react';
import type { FC, SyntheticEvent } from 'react';

import { Button } from '#ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

import { orphanSessionAtomFn } from '../../atoms/boundHarnessAtoms.ts';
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
  const actions = useSessionActions({ canRename: onRenameRequest !== undefined, entry, onBeforeAction, onClientError });
  const [open, setOpen] = useState(false);
  const [directoriesOpen, setDirectoriesOpen] = useState(false);

  // Start editing only once the menu has closed, or the closing menu takes focus from the input.
  const renameRequested = useRef(false);

  return (
    <>
      <DropdownMenu
        onOpenChange={next => {
          setOpen(next);
          if (next) {
            renameRequested.current = false;
            onInteractionChange?.(true);
          }
        }}
        onOpenChangeComplete={next => {
          if (next) return;
          // The ref stays set: the menu's own deferred focus return still reads it.
          if (renameRequested.current) onRenameRequest?.();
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
          // Rename moves focus into the title input; returning it to this trigger would blur-commit the edit.
          finalFocus={() => !renameRequested.current}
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
              onClick={() => {
                renameRequested.current = true;
              }}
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
            onClick={() => {
              setDirectoriesOpen(true);
            }}
          >
            <FolderTree aria-hidden />
            Directories…
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={actions.delete.disabled}
            onClick={() => {
              onDeleteRequest(entry);
            }}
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
