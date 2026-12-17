import { Brain } from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import type { FC } from 'react';

import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceLine, TraceTitle } from '#ui/trace';

import { isLimitFailure } from '../../../../host/sessionFailureRetry.ts';
import type { AvailableCommand, ChatItem } from '../../../../host/sessionUpdateReducer.ts';
import { SessionFailureRow } from '../chatItems/SessionFailureRow.tsx';
import { SubagentItemView } from '../chatItems/SubagentItemView.tsx';
import { ToolCallView } from '../chatItems/ToolCallView.tsx';
import { ChatItemView } from '../ChatItemView.tsx';
import { splitWorkSegments, workItemPreviewText, workSegmentLabel } from './groupChatItems.ts';
import type { WorkRegion, WorkSegment } from './groupChatItems.ts';
import { workRegionLabel } from './workRegionLabel.ts';
import { workRegionPhrase } from './workRegionPhrase.ts';

/** One line for a collapsed in-flight region's latest Work item. */
const WorkItemPreview: FC<{ item: ChatItem }> = ({ item }) => {
  switch (item.kind) {
    case 'tool_call':
      return <ToolCallView item={item} preview />;
    case 'session_failure':
      return <SessionFailureRow item={item} />;
    case 'agent_thought':
    case 'plan':
      return (
        <li className="flex items-center gap-2 px-1 py-0.5 text-muted-foreground">
          {item.kind === 'agent_thought' ? <Brain aria-hidden className="size-4 shrink-0" /> : null}
          <span className="min-w-0 truncate text-sm">{workItemPreviewText(item)}</span>
        </li>
      );
    default:
      return null;
  }
};

const ChatItemList: FC<{
  availableCommands?: readonly AvailableCommand[];
  items: readonly ChatItem[];
  /** Id of the item still streaming, if any. */
  runningId?: string;
}> = ({ availableCommands, items, runningId }) => (
  <ul className="m-0 list-none p-0">
    {items.map(item => (
      <ChatItemView availableCommands={availableCommands} item={item} key={item.id} running={item.id === runningId} />
    ))}
  </ul>
);

/** A segment of one item renders as that item, flat; two or more fold under a summary line. */
const WorkSegmentView: FC<{
  availableCommands?: readonly AvailableCommand[];
  defaultOpen: boolean;
  runningId?: string;
  segment: WorkSegment;
}> = ({ availableCommands, defaultOpen, runningId, segment }) => {
  const [only, ...rest] = segment.items;
  if (only !== undefined && rest.length === 0) {
    return <ChatItemView availableCommands={availableCommands} item={only} running={only.id === runningId} />;
  }
  return (
    <li>
      <TraceCollapsible defaultOpen={defaultOpen}>
        <TraceCollapsibleTrigger className="p-1">
          <TraceLine>
            <TraceTitle>{workSegmentLabel(segment)}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent keepMounted={false}>
          <ChatItemList availableCommands={availableCommands} items={segment.items} runningId={runningId} />
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </li>
  );
};

type WorkRegionViewProps = {
  availableCommands?: readonly AvailableCommand[];
  inFlight: boolean;
  region: WorkRegion;
};

/**
 * `groupChatItems` rebuilds region objects every call; compare by content so unchanged regions skip re-rendering.
 * Must compare every `WorkRegion` field that `WorkRegionView`, `workRegionLabel` and `isLiveRegion` read (`kind` is
 * constant): adding a field to `WorkRegion` means updating this.
 */
const sameRegion = (a: WorkRegion, b: WorkRegion): boolean =>
  a === b ||
  (a.id === b.id &&
    a.isLastTurn === b.isLastTurn &&
    a.isLastInTurn === b.isLastInTurn &&
    a.userMessage === b.userMessage &&
    a.items.length === b.items.length &&
    a.items.every((item, i) => item === b.items[i]));

export const WorkRegionView: FC<WorkRegionViewProps> = memo(
  ({ availableCommands, inFlight, region }) => {
    const [open, setOpen] = useState(false);
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
      if (!inFlight) return;
      const id = setInterval(() => {
        setNow(Date.now());
      }, 1000);
      return () => {
        clearInterval(id);
      };
    }, [inFlight]);
    const segments = splitWorkSegments(region.items);
    const segmentCount = segments.filter(entry => entry.kind === 'work_segment').length;
    // Open region going from flat to segmented: keep what the user was reading open in the first segment.
    const [prevSegmentCount, setPrevSegmentCount] = useState(segmentCount);
    const [firstSegmentOpen, setFirstSegmentOpen] = useState(false);
    if (segmentCount !== prevSegmentCount) {
      setPrevSegmentCount(segmentCount);
      if (open && prevSegmentCount === 1) setFirstSegmentOpen(true);
    }
    const firstSegmentId = segments.find(entry => entry.kind === 'work_segment')?.id;
    const latest = region.items.findLast(item => item.kind !== 'subagent' && !isLimitFailure(item));
    const runningId = inFlight ? latest?.id : undefined;
    const subagents = region.items.filter(item => item.kind === 'subagent');
    const limitFailures = region.items.filter(isLimitFailure);
    return (
      <li className="pt-0 pb-1">
        <TraceCollapsible
          onOpenChange={next => {
            setOpen(next);
            setFirstSegmentOpen(false);
          }}
          open={open}
        >
          <div className="pt-1">
            <TraceCollapsibleTrigger className="p-1">
              <TraceLine>
                <TraceTitle>{workRegionLabel(region, inFlight, now, workRegionPhrase(region.id))}</TraceTitle>
              </TraceLine>
            </TraceCollapsibleTrigger>
          </div>
          {!open && subagents.length > 0 ? (
            <ul className="m-0 list-none p-0 ps-2">
              {subagents.map(item => (
                <SubagentItemView item={item} key={item.id} />
              ))}
            </ul>
          ) : null}
          {!open && limitFailures.length > 0 ? (
            <ul className="m-0 list-none p-0 ps-2">
              {limitFailures.map(item => (
                <SessionFailureRow item={item} key={item.id} />
              ))}
            </ul>
          ) : null}
          {inFlight && !open && latest !== undefined ? (
            <ul className="m-0 list-none p-0 ps-2">
              <WorkItemPreview item={latest} />
            </ul>
          ) : null}
          <TraceCollapsibleContent keepMounted={false}>
            {segmentCount === 1 ? (
              <ChatItemList availableCommands={availableCommands} items={region.items} runningId={runningId} />
            ) : (
              <ul className="m-0 list-none p-0">
                {segments.map(entry =>
                  entry.kind === 'work_segment' ? (
                    <WorkSegmentView
                      availableCommands={availableCommands}
                      defaultOpen={firstSegmentOpen && entry.id === firstSegmentId}
                      key={`segment-${entry.id}`}
                      runningId={runningId}
                      segment={entry}
                    />
                  ) : (
                    <ChatItemView
                      availableCommands={availableCommands}
                      item={entry}
                      key={entry.id}
                      running={entry.id === runningId}
                    />
                  ),
                )}
              </ul>
            )}
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </li>
    );
  },
  (prev, next) =>
    prev.inFlight === next.inFlight &&
    prev.availableCommands === next.availableCommands &&
    sameRegion(prev.region, next.region),
);
WorkRegionView.displayName = 'WorkRegionView';
