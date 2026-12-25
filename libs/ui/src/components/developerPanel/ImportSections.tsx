import type { LegacyBranchImportEntry, PeerImportResult } from '@lib/orchestration/protocol';
import { Effect } from 'effect';
import { LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FC } from 'react';

import { Badge } from '#ui/badge';
import { Button } from '#ui/button';

import { hubStore, onHubStoreEvent } from '../../host/hubStore.ts';
import { importFromDev, peerImportFailureMessage, retryLegacyBranchImports } from '../../host/peerImport.ts';
import { hostRunPromise } from '../../hostRuntime.ts';
import { Section } from './SessionStateView.tsx';

const counts = (entry: {
  readonly linksAdded: number;
  readonly projectsAdded: number;
  readonly sessionsAdded: number;
  readonly workstreamsAdded: number;
}): string =>
  `${entry.sessionsAdded} sessions, ${entry.projectsAdded} Projects, ${entry.workstreamsAdded} Workstreams, ${entry.linksAdded} links added`;

const resultText = (result: PeerImportResult): string => {
  if (result._tag === 'unavailable') {
    return peerImportFailureMessage(result.code, result.source);
  }
  return result.sessionsAdded + result.projectsAdded + result.workstreamsAdded + result.linksAdded === 0
    ? 'Already up to date.'
    : `${counts(result)}.`;
};

/** Production's on-demand pull of HOA Dev's history. */
export const ImportFromDevSection: FC<{ readonly available: boolean }> = ({ available }) => {
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState<string>();
  const run = () => {
    setImporting(true);
    setMessage(undefined);
    hostRunPromise(
      importFromDev.pipe(
        Effect.map(resultText),
        Effect.catch(error => Effect.succeed(error.message)),
      ),
    )
      .then(setMessage)
      .catch(() => {
        setMessage('The import failed. Check the HOA logs.');
      })
      .finally(() => {
        setImporting(false);
      });
  };
  return (
    <Section title="Import from HOA Dev">
      <div>
        <Button disabled={!available || importing} onClick={run} variant="outline">
          {importing ? (
            <>
              <LoaderCircle className="animate-spin" />
              Importing...
            </>
          ) : (
            'Import from HOA Dev'
          )}
        </Button>
      </div>
      {message === undefined ? null : <p className="text-sm text-muted-foreground">{message}</p>}
    </Section>
  );
};

/** What HOA Dev did with the per-branch databases earlier builds left in `~/.hoa`; hidden when there are none. */
export const LegacyImportsSection: FC<{ readonly available: boolean }> = ({ available }) => {
  const [entries, setEntries] = useState<readonly LegacyBranchImportEntry[]>([]);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!available) {
      return undefined;
    }
    let cancelled = false;
    let generation = 0;
    const refresh = () => {
      generation += 1;
      const request = generation;
      hostRunPromise(hubStore.legacyBranchImportStatus({}))
        .then(report => {
          if (!cancelled && request === generation) {
            setEntries(report.entries);
          }
        })
        .catch(() => undefined);
    };
    refresh();
    const unsubscribe = onHubStoreEvent(event => {
      if (event._tag === 'connected' || event.change.kind === 'legacyImports') {
        refresh();
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [available]);

  const retry = () => {
    setRetrying(true);
    setError(undefined);
    hostRunPromise(retryLegacyBranchImports)
      .then(report => {
        setEntries(report.entries);
      })
      .catch(() => {
        setError('The retry failed. Check the HOA logs.');
      })
      .finally(() => {
        setRetrying(false);
      });
  };

  if (entries.length === 0) {
    return null;
  }
  return (
    <Section title="Legacy branch imports">
      {entries.map(entry => (
        <div className="flex flex-wrap items-center gap-2 text-sm" key={entry.filename}>
          <span className="font-mono text-xs">{entry.filename}</span>
          <Badge
            className={
              entry.status === 'imported'
                ? 'bg-success/15 text-success-foreground'
                : 'bg-destructive/15 text-destructive'
            }
            variant="outline"
          >
            {entry.status}
          </Badge>
          <span className="text-muted-foreground">
            {entry.code === null ? counts(entry) : peerImportFailureMessage(entry.code, 'prod')}
          </span>
        </div>
      ))}
      {entries.some(entry => entry.status === 'failed') ? (
        <div>
          <Button disabled={!available || retrying} onClick={retry} variant="outline">
            {retrying ? <LoaderCircle className="animate-spin" /> : null}
            Retry failed imports
          </Button>
        </div>
      ) : null}
      {error === undefined ? null : <p className="text-sm text-muted-foreground">{error}</p>}
    </Section>
  );
};
