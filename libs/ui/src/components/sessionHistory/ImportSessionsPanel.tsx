import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { Archive, ArrowLeft } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { cn } from '#ui/hoa/cn';
import { Spinner } from '#ui/spinner';

import { showArchivedAtom } from '../../atoms/backendState.atoms.ts';
import {
  closeImportAtomFn,
  importLoadMoreAtomFn,
  importRefreshConnectionsAtomFn,
  importRetryTargetAtomFn,
  importSessionAtomFn,
  openImportAtomFn,
} from '../../atoms/boundHarnessAtoms.ts';
import { importConnectionsAtom, importRowsAtom, importStateAtom } from '../../atoms/importSessions.atoms.ts';
import type { UnifiedHistoryEntry } from '../../host/acpSessionBootstrap.ts';
import { agentLaunchTargetLabel, MOUNTED_AGENT_LAUNCH_TARGETS } from '../../host/agentLaunchTarget.ts';
import { importRowTime } from '../../host/importRowTime.ts';
import { sessionEntryKey } from '../../host/sessionEntryKey.ts';
import { AgentLaunchTargetIcon } from '../AgentLaunchTargetIcon.tsx';
import { HighlightFzfChars } from '../HighlightFzfChars.tsx';
import { filterSessionHistoryMatches } from './filterSessionHistoryMatches.ts';
import { DEFAULT_SESSION_TITLE } from './sessionRowMeta.ts';
import { SessionSearchField } from './SessionSearchField.tsx';

type Match = { readonly entry: UnifiedHistoryEntry; readonly positions: ReadonlySet<number> | undefined };

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Could not import this session';

/**
 * Import: the in-panel mode of Session History that lists `session/list` rows of `cwd` from every usable launch target
 * (one merged list, newest Last prompt time first) and turns a confirmed row into a Tracked session.
 */
export const ImportSessionsPanel: FC<{
  /** Desktop: the Project whose cwd is listed; imported sessions join it. */
  readonly projectId?: string;
  /** VS Code: the Workspace cwd to list; imported sessions join the window's Project. Exactly one of `projectId` and `cwd`. */
  readonly cwd?: string;
  readonly onClientError: (error: unknown) => void;
  /** Back arrow, or a confirmed Import: return to Session History. */
  readonly onDone: () => void;
}> = ({ cwd, onClientError, onDone, projectId }) => {
  const openImport = useAtomSet(openImportAtomFn, { mode: 'promise' });
  const closeImport = useAtomSet(closeImportAtomFn, { mode: 'promise' });
  const loadMore = useAtomSet(importLoadMoreAtomFn, { mode: 'promise' });
  const refreshConnections = useAtomSet(importRefreshConnectionsAtomFn, { mode: 'promise' });
  const retry = useAtomSet(importRetryTargetAtomFn, { mode: 'promise' });
  const importSession = useAtomSet(importSessionAtomFn, { mode: 'promise' });
  const state = useAtomValue(importStateAtom);
  const connections = useAtomValue(importConnectionsAtom);
  const rows = useAtomValue(importRowsAtom);
  const showArchived = useAtomValue(showArchivedAtom);
  const [query, setQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [rowError, setRowError] = useState<{ readonly key: string; readonly message: string } | undefined>();
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    openImport(projectId ?? { cwd: cwd ?? '' }).catch(onClientError);
    return () => {
      closeImport(undefined).catch(onClientError);
    };
  }, [closeImport, cwd, onClientError, openImport, projectId]);

  useEffect(() => {
    if (state.cwd !== undefined) refreshConnections(undefined).catch(onClientError);
  }, [connections, refreshConnections, onClientError, state.cwd]);

  const trimmed = query.trim();
  const matches: readonly Match[] = useMemo(() => {
    if (trimmed === '') {
      return rows
        .filter(entry => showArchived || entry.archived !== true)
        .map(entry => ({ entry, positions: undefined }));
    }
    // A typed query includes archived rows whatever Show archived says.
    return filterSessionHistoryMatches(rows, trimmed);
  }, [rows, showArchived, trimmed]);

  const loading = MOUNTED_AGENT_LAUNCH_TARGETS.some(launchTarget => state.targets[launchTarget].status === 'loading');
  const hasMore = MOUNTED_AGENT_LAUNCH_TARGETS.some(launchTarget => state.targets[launchTarget].status === 'idle');
  const unsupported = MOUNTED_AGENT_LAUNCH_TARGETS.filter(
    launchTarget => state.targets[launchTarget].status === 'unsupported',
  );
  const failed = MOUNTED_AGENT_LAUNCH_TARGETS.filter(launchTarget => state.targets[launchTarget].status === 'error');

  // The end of the list scrolls into view: fetch the next page of every target that still has one.
  useEffect(() => {
    const node = sentinel.current;
    if (node === null || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) loadMore(undefined).catch(onClientError);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [loadMore, onClientError, hasMore, loading, matches.length]);

  // While a query is active the list pages in the background until every cursor is exhausted (no server-side search).
  useEffect(() => {
    if (trimmed !== '' && hasMore && !loading) loadMore(undefined).catch(onClientError);
  }, [hasMore, loadMore, loading, onClientError, trimmed]);

  const confirm = (entry: UnifiedHistoryEntry) => {
    const key = sessionEntryKey(entry);
    setConfirming(true);
    setRowError(undefined);
    importSession({ launchTarget: entry.launchTarget, sessionId: entry.sessionId })
      .then(() => {
        onDone();
      })
      .catch((error: unknown) => {
        setConfirming(false);
        setRowError({ key, message: errorMessage(error) });
      });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 px-2 py-1">
        <Button aria-label="Back" onClick={onDone} size="icon-sm" variant="ghost">
          <ArrowLeft aria-hidden />
        </Button>
        <div className="min-w-0 flex-1">
          <SessionSearchField
            ariaLabel="Search sessions to import"
            onChange={setQuery}
            onClear={() => {
              setQuery('');
            }}
            value={query}
          />
        </div>
      </div>
      {unsupported.map(launchTarget => (
        <p className="m-0 px-2 text-sm text-muted-foreground" key={launchTarget}>
          {agentLaunchTargetLabel(launchTarget)} does not support listing sessions.
        </p>
      ))}
      {failed.length === 0 ? null : (
        <div className="flex shrink-0 flex-wrap gap-1 px-2 pb-1">
          {failed.map(launchTarget => (
            <Button
              key={launchTarget}
              onClick={() => {
                retry(launchTarget).catch(onClientError);
              }}
              size="xs"
              variant="destructive"
            >
              {agentLaunchTargetLabel(launchTarget)} failed — Retry
            </Button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {matches.length === 0 && !loading && !hasMore ? (
          <p className="m-0 p-4 text-sm text-muted-foreground">
            {trimmed === '' ? 'No sessions to import.' : 'No matching sessions.'}
          </p>
        ) : null}
        <ul className="m-0 list-none p-0">
          {matches.map(({ entry, positions }) => {
            const key = sessionEntryKey(entry);
            const selected = selectedKey === key;
            const archived = entry.archived === true;
            const title = entry.title ?? DEFAULT_SESSION_TITLE;
            const time = importRowTime(entry);
            return (
              <li className="m-0 p-0" key={key}>
                <div
                  aria-label={title}
                  className={cn(
                    'flex w-full cursor-pointer items-center gap-1.5 px-2 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset',
                    selected ? 'bg-muted' : 'hover:bg-muted/60',
                  )}
                  onClick={() => {
                    if (!confirming) setSelectedKey(key);
                  }}
                  onKeyDown={event => {
                    if (event.target !== event.currentTarget || confirming) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelectedKey(key);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                >
                  <span className={cn('inline-flex', archived && 'opacity-50')}>
                    <AgentLaunchTargetIcon launchTarget={entry.launchTarget} />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className={cn('truncate leading-snug', archived && 'text-muted-foreground')}>
                      {positions === undefined ? title : <HighlightFzfChars positions={positions} text={title} />}
                    </span>
                    {time === undefined ? null : (
                      <span className="text-xs text-muted-foreground">{time.toLocaleString()}</span>
                    )}
                    {rowError?.key === key ? (
                      <span className="text-xs text-destructive" role="alert">
                        {rowError.message}
                      </span>
                    ) : null}
                  </div>
                  {archived ? (
                    <span className="inline-flex text-muted-foreground/70" title="Archived">
                      <Archive aria-label="Archived" className="size-3.5" role="img" />
                    </span>
                  ) : null}
                  {selected ? (
                    <Button
                      disabled={confirming}
                      onClick={event => {
                        event.stopPropagation();
                        confirm(entry);
                      }}
                      size="sm"
                    >
                      {confirming ? <Spinner aria-label="Importing" className="size-3.5" /> : 'confirm'}
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="flex min-h-6 justify-center py-2" ref={sentinel}>
          {loading ? <Spinner aria-label="Loading sessions" className="size-4" /> : null}
        </div>
      </div>
    </div>
  );
};
