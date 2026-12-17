import { CircleCheck, CircleDashed, CircleX, ListChecks, LoaderCircle } from 'lucide-react';
import type { FC } from 'react';

import { Trace, TraceDescription, TraceIcon, TraceLine, TraceTitle } from '#ui/trace';

import type { ChatItemOf } from './chatItemOf.ts';

type PlanEntry = ChatItemOf<'plan'>['entries'][number];

const traceStatus = (status: string | undefined): 'error' | 'pending' | 'running' | undefined => {
  switch (status) {
    case 'failed':
      return 'error';
    case 'in_progress':
      return 'running';
    case 'pending':
      return 'pending';
    default:
      return undefined;
  }
};

const EntryIcon: FC<{ readonly status: string | undefined }> = ({ status }) => {
  switch (status) {
    case 'completed':
      return <CircleCheck />;
    case 'failed':
    case 'cancelled':
      return <CircleX />;
    case 'in_progress':
      return <LoaderCircle className="animate-spin motion-reduce:animate-none" />;
    default:
      return <CircleDashed />;
  }
};

/** Plan steps as Trace lines; each entry keeps its ACP status and priority as visible text. */
export const PlanEntries: FC<{ readonly entries: readonly PlanEntry[]; readonly id: string }> = ({ entries, id }) => (
  <Trace className="gap-1">
    {entries.map(entry => (
      <TraceLine key={`${id}-${entry.content}`} status={traceStatus(entry.status)}>
        <TraceIcon>
          <EntryIcon status={entry.status} />
        </TraceIcon>
        <TraceTitle className="whitespace-normal">{entry.content}</TraceTitle>
        {entry.status === undefined ? null : (
          <TraceDescription data-status={entry.status}>{entry.status}</TraceDescription>
        )}
        {entry.priority === undefined ? null : <TraceDescription>{entry.priority}</TraceDescription>}
      </TraceLine>
    ))}
  </Trace>
);

export const PlanView: FC<{ readonly item: ChatItemOf<'plan'> }> = ({ item }) => (
  <li className="px-1 py-2">
    <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
      <ListChecks aria-hidden className="size-4" />
      Plan
    </div>
    <PlanEntries entries={item.entries} id={item.id} />
  </li>
);
