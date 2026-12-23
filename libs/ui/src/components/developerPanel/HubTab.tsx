import { useAtomValue } from '@effect/atom-react';
import { buildTarget } from '@lib/context-services';
import { Predicate } from 'effect';
import type { FC } from 'react';

import { Badge } from '#ui/badge';
import { Button } from '#ui/button';

import { hubAvailabilityAtom, hubWireEntriesAtom, sessionHubStatusesAtom } from '../../atoms/hub.atoms.ts';
import type { HubAvailability } from '../../host/hubConnection.ts';
import { clearHubWire } from '../../host/hubWireLog.ts';
import type { HubWireEntry } from '../../host/hubWireLog.ts';
import { DiagnosticEntry, DiagnosticPre } from './DiagnosticEntry.tsx';
import { ImportFromDevSection, LegacyImportsSection } from './ImportSections.tsx';
import { Section } from './SessionStateView.tsx';

const availabilityClass = (availability: HubAvailability): string =>
  availability._tag === 'available'
    ? 'bg-success/15 text-success-foreground'
    : availability._tag === 'connecting'
      ? 'bg-warning/15 text-warning-foreground'
      : 'bg-destructive/15 text-destructive';

const entryTitle = (entry: HubWireEntry): string => {
  const time = new Date(entry.timestamp).toLocaleTimeString();
  const arrow = entry.direction === 'sent' ? '→' : '←';
  const { message } = entry;
  if (!Predicate.isObject(message)) {
    return `${time} ${arrow}`;
  }
  const detail = typeof message.tool === 'string' ? ` ${message.tool}` : '';
  return `${time} ${arrow} ${String(message.type)}${detail}`;
};

/** Developer panel: hub connection, per-session hub status, and the `/clients` frames sent and received. */
export const HubTab: FC<{
  /** The Host says whether this app may pull HOA Dev's history (a production desktop build). */
  readonly canImportFromDev?: boolean;
  readonly showLegacyImports?: boolean;
}> = ({ canImportFromDev = false, showLegacyImports = buildTarget === 'dev' }) => {
  const availability = useAtomValue(hubAvailabilityAtom);
  const statuses = useAtomValue(sessionHubStatusesAtom);
  const wire = useAtomValue(hubWireEntriesAtom);

  return (
    <div className="flex flex-col gap-4">
      <Section title="Connection">
        <div className="flex items-center gap-2">
          <Badge className={availabilityClass(availability)} variant="outline">
            {availability._tag}
          </Badge>
          {availability._tag === 'unavailable' ? <span className="text-sm">{availability.reason}</span> : null}
        </div>
      </Section>
      {canImportFromDev ? <ImportFromDevSection available={availability._tag === 'available'} /> : null}
      {showLegacyImports ? <LegacyImportsSection available={availability._tag === 'available'} /> : null}
      <Section title={`Sessions (${statuses.size})`}>
        {statuses.size === 0 ? (
          <p className="text-sm text-muted-foreground">No sessions yet.</p>
        ) : (
          [...statuses].map(([key, status]) => (
            <p className="font-mono text-xs" key={key}>
              {key.replace('\u0000', ' / ')}: {status._tag === 'bound' ? 'bound' : `none (${status.reason})`}
            </p>
          ))
        )}
      </Section>
      <Section title={`Messages (${wire.length})`}>
        <div>
          <Button disabled={wire.length === 0} onClick={clearHubWire} variant="outline">
            Clear
          </Button>
        </div>
        {wire.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hub traffic yet.</p>
        ) : (
          wire.toReversed().map(entry => (
            <DiagnosticEntry key={entry.id} title={entryTitle(entry)}>
              <DiagnosticPre>{JSON.stringify(entry.message, null, 2)}</DiagnosticPre>
            </DiagnosticEntry>
          ))
        )}
      </Section>
    </div>
  );
};
