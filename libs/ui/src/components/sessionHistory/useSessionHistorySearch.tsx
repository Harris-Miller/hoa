import { useAtom, useAtomSet, useAtomValue } from '@effect/atom-react';
import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

import { allLaunchTargetPhasesAtom } from '../../atoms/backendState.atoms.ts';
import { activateSessionAtomFn } from '../../atoms/boundHarnessAtoms.ts';
import { sessionHistorySearchAtom } from '../../atoms/sessionHistorySearch.atoms.ts';
import { sessionEntryKey } from '../../host/sessionEntryKey.ts';
import { ConfirmSessionDeleteDialog } from './ConfirmSessionDeleteDialog.tsx';
import { filterSessionHistoryMatches } from './filterSessionHistoryMatches.ts';
import { isSessionHistoryEntryAvailable } from './isSessionHistoryEntryAvailable.ts';
import { SessionHistoryRow } from './SessionHistoryRow.tsx';
import { SessionSearchField } from './SessionSearchField.tsx';
import { useSessionDeleteRequest } from './useSessionDeleteRequest.ts';
import { VirtualSearchResults } from './VirtualSearchResults.tsx';

export const useSessionHistorySearch = ({
  entries,
  scope,
  disabled = false,
  onClientError,
  selectedSessionId,
  caption,
}: {
  readonly entries: readonly UnifiedHistoryEntry[];
  readonly scope: string | undefined;
  readonly disabled?: boolean;
  readonly onClientError: (error: unknown) => void;
  readonly selectedSessionId: string | undefined;
  readonly caption?: (entry: UnifiedHistoryEntry) => string;
}) => {
  const [state, setState] = useAtom(sessionHistorySearchAtom);
  const query = state.scope === scope ? state.query : '';
  const setQuery = (value: string) => {
    setState({ scope, query: value });
  };
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const phases = useAtomValue(allLaunchTargetPhasesAtom);
  const activate = useAtomSet(activateSessionAtomFn, { mode: 'promise' });
  const { clearDeleteTarget, deleteTarget, requestDelete } = useSessionDeleteRequest(onClientError);
  const trimmed = query.trim();
  const matches = useMemo(() => (trimmed ? filterSessionHistoryMatches(entries, trimmed) : []), [entries, trimmed]);
  const available = matches.filter(({ entry }) =>
    isSessionHistoryEntryAvailable(entry, phases.find(phase => phase.launchTarget === entry.launchTarget)?.phase),
  );
  const eligibleKeys = available.map(({ entry }) => sessionEntryKey(entry)).join('\n');
  const [cursor, setCursor] = useState({ query: '', eligibleKeys: '', index: 0 });
  if (cursor.query !== query || cursor.eligibleKeys !== eligibleKeys) {
    setCursor({ query, eligibleKeys, index: 0 });
  }
  const highlightedIndex = cursor.query === query && cursor.eligibleKeys === eligibleKeys ? cursor.index : 0;
  const highlighted = available[highlightedIndex] ?? available[0];
  const highlightedKey = highlighted === undefined ? undefined : sessionEntryKey(highlighted.entry);
  const clear = () => {
    setQuery('');
    inputRef.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      clear();
      return;
    }
    if (event.target !== inputRef.current || event.nativeEvent.isComposing || !trimmed) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setCursor({
        query,
        eligibleKeys,
        index: Math.max(0, Math.min(available.length - 1, highlightedIndex + (event.key === 'ArrowDown' ? 1 : -1))),
      });
    } else if (event.key === 'Enter' && highlighted !== undefined) {
      event.preventDefault();
      setQuery('');
      activate({ launchTarget: highlighted.entry.launchTarget, sessionId: highlighted.entry.sessionId }).catch(
        onClientError,
      );
    }
  };
  const field = (
    <div className="shrink-0 px-2 py-1">
      <SessionSearchField
        ariaLabel="Search sessions"
        describedBy={`${id}-status`}
        disabled={disabled}
        inputRef={inputRef}
        onChange={setQuery}
        onClear={clear}
        onKeyDown={onKeyDown}
        value={query}
      />
      <div aria-live="polite" className="sr-only" id={`${id}-status`}>
        {trimmed && highlighted !== undefined ? `Highlighted ${highlighted.entry.title ?? 'New Session'}` : ''}
      </div>
    </div>
  );
  const results = (
    <div className="flex h-full min-h-0 flex-col">
      <span className="px-4 text-xs text-muted-foreground">
        {matches.length} {matches.length === 1 ? 'result' : 'results'}
      </span>
      <VirtualSearchResults
        matches={matches}
        highlightedKey={highlightedKey}
        resetKey={`${scope}:${query}:${eligibleKeys}:${highlightedIndex}`}
        renderRow={(entry, positions, onInteractionChange) => (
          <SessionHistoryRow
            onInteractionChange={active => {
              onInteractionChange(sessionEntryKey(entry), active);
            }}
            caption={caption?.(entry)}
            entry={entry}
            selected={selectedSessionId === entry.sessionId}
            highlighted={highlighted !== undefined && sessionEntryKey(highlighted.entry) === sessionEntryKey(entry)}
            positions={positions}
            onActivate={() => {
              setQuery('');
            }}
            onClientError={onClientError}
            onDeleteRequest={requestDelete}
          />
        )}
      />
      <ConfirmSessionDeleteDialog onCancel={clearDeleteTarget} onClientError={onClientError} target={deleteTarget} />
    </div>
  );
  return { active: trimmed !== '', field, results };
};
