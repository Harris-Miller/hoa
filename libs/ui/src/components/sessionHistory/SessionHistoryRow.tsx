import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { sessionDirectoriesBadge } from '@lib/orchestration/harness/sessionDirectories';
import { hasBackgroundActivity } from '@lib/orchestration/harness/subagent';
import { cn } from 'cn';
import { Archive, FolderTree } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FC } from 'react';

import { Checkbox } from '#ui/checkbox';
import { Spinner } from '#ui/spinner';

import { backendHarnessSnapshotAtom } from '../../atoms/backendState.atoms.ts';
import { activateSessionAtomFn } from '../../atoms/boundHarnessAtoms.ts';
import { needsReopen } from '../../host/reopenCwd.ts';
import { AgentLaunchTargetIcon } from '../AgentLaunchTargetIcon.tsx';
import { HighlightFzfChars } from '../HighlightFzfChars.tsx';
import { isSessionHistoryEntryAvailable } from './isSessionHistoryEntryAvailable.ts';
import { noopClientError } from './noopClientError.ts';
import { SessionActionsMenu } from './SessionActionsMenu.tsx';
import { SessionRow } from './SessionRow.tsx';
import { DEFAULT_SESSION_TITLE } from './sessionRowMeta.ts';
import { SessionTitleInlineRename } from './SessionTitleInlineRename.tsx';
import { useSessionTitleRename } from './useSessionTitleRename.ts';

export const SessionHistoryRow: FC<{
  /** Secondary line under the title (Pinned region shows the session's folder). */
  readonly caption?: string;
  /** Nesting level (Handoff targets under their source); indents the row. */
  readonly depth?: number;
  readonly onInteractionChange?: (active: boolean) => void;
  readonly entry: UnifiedHistoryEntry;
  readonly onClientError?: (error: unknown) => void;
  readonly onDeleteRequest: (entry: UnifiedHistoryEntry) => void;
  readonly selected: boolean;
  readonly positions?: ReadonlySet<number>;
  readonly highlighted?: boolean;
  readonly onActivate?: () => void;
  /** Bulk select mode: a checkbox replaces activation and the Session actions menu. */
  readonly selection?: { readonly checked: boolean; readonly onToggle: () => void };
  /** Set when the row sits in a Workstream (adds Unlink to the actions menu). */
  readonly workstream?: { readonly archived: boolean };
}> = ({
  caption,
  depth = 0,
  onInteractionChange,
  entry,
  onClientError = noopClientError,
  onDeleteRequest,
  selected,
  positions,
  highlighted,
  onActivate,
  selection,
  workstream,
}) => {
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const snapshot = useAtomValue(backendHarnessSnapshotAtom(entry.launchTarget));
  const rename = useSessionTitleRename(entry.sessionId);
  const interacting = focused || menuOpen || rename.titleProps.editing;
  const onInteractionChangeRef = useRef(onInteractionChange);
  useEffect(() => {
    onInteractionChangeRef.current = onInteractionChange;
  });
  useEffect(() => {
    if (!interacting) return undefined;
    onInteractionChangeRef.current?.(true);
    return () => onInteractionChangeRef.current?.(false);
  }, [interacting]);
  const activateSession = useAtomSet(activateSessionAtomFn, { mode: 'promise' });

  const session = entry.sessionId in snapshot.sessions ? snapshot.sessions[entry.sessionId] : undefined;
  const pendingClientRequest =
    session?.pendingClientRequest !== undefined || hasBackgroundActivity(snapshot, entry.sessionId);
  const displayTitle = entry.title ?? DEFAULT_SESSION_TITLE;
  const unavailable = !isSessionHistoryEntryAvailable(entry, snapshot.phase);
  const archived = entry.archived === true;
  const directoriesBadge = sessionDirectoriesBadge(entry);

  const activateHistoryEntry = () => {
    if (unavailable) return;
    if (selection !== undefined) {
      selection.onToggle();
      return;
    }
    onActivate?.();
    // activateSession selects + no-ops when already active/activating (Codex-safe); unarchives an archived entry first.
    activateSession({ launchTarget: entry.launchTarget, sessionId: entry.sessionId }).catch(onClientError);
  };

  return (
    <SessionRow
      actions={
        selection === undefined ? (
          <SessionActionsMenu
            entry={entry}
            onClientError={onClientError}
            onDeleteRequest={onDeleteRequest}
            onInteractionChange={setMenuOpen}
            onRenameRequest={rename.onRenameRequest}
            workstream={workstream}
          />
        ) : undefined
      }
      actionsPinned={menuOpen}
      ariaLabel={positions === undefined ? undefined : displayTitle}
      badges={
        <>
          {archived ? (
            <span className="inline-flex shrink-0 text-muted-foreground/70" title="Archived">
              <Archive aria-label="Archived" className="size-3.5" role="img" />
            </span>
          ) : null}
          {directoriesBadge === undefined ? null : (
            <span className="inline-flex shrink-0 text-muted-foreground/70" title={directoriesBadge}>
              <FolderTree aria-label={directoriesBadge} className="size-3.5" role="img" />
            </span>
          )}
          {pendingClientRequest ? <Spinner aria-label="Pending client request" className="size-3.5 shrink-0" /> : null}
        </>
      }
      depth={depth}
      highlighted={highlighted}
      icon={
        <span className={cn('inline-flex shrink-0', archived && 'opacity-50')}>
          <AgentLaunchTargetIcon launchTarget={entry.launchTarget} size={14} />
        </span>
      }
      leading={
        selection === undefined ? undefined : (
          <Checkbox
            aria-label={`Select ${displayTitle}`}
            checked={selection.checked}
            disabled={unavailable}
            onCheckedChange={selection.onToggle}
            onClick={event => {
              event.stopPropagation();
            }}
          />
        )
      }
      onActivate={activateHistoryEntry}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
      onFocusCapture={() => {
        setFocused(true);
      }}
      selected={selected}
      unavailable={unavailable}
    >
      <div className={cn('flex min-w-0 flex-col', rename.titleProps.editing ? 'flex-1' : 'flex-[0_1_auto]')}>
        <SessionTitleInlineRename {...rename.titleProps} entry={entry} onClientError={onClientError}>
          <span
            className={cn(
              'line-clamp-2 w-full text-xs leading-snug',
              selected && 'font-semibold',
              archived && 'text-muted-foreground opacity-50',
            )}
          >
            {positions === undefined ? displayTitle : <HighlightFzfChars text={displayTitle} positions={positions} />}
          </span>
        </SessionTitleInlineRename>
        {caption === undefined ? null : <span className="truncate text-xs text-muted-foreground">{caption}</span>}
        {needsReopen(session, entry) ? (
          <span className="text-xs text-muted-foreground">Snooze and reopen to use its new folder</span>
        ) : null}
      </div>
      <div className="flex-1" />
    </SessionRow>
  );
};
