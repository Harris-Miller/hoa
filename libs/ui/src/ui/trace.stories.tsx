import { ArrowLeftRight } from 'lucide-react';

import { Marker, MarkerContent, MarkerIcon } from '#ui/marker';
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from '#ui/trace';

const meta = { title: 'UI/Trace' };
export default meta;

export const Lines = () => (
  <Trace>
    <TraceLine>
      <TraceTitle>Read file</TraceTitle>
    </TraceLine>
    <TraceLine status="running">
      <TraceTitle>Running tests</TraceTitle>
      <TraceDescription>in_progress</TraceDescription>
    </TraceLine>
    <TraceLine status="pending">
      <TraceTitle>Queued step</TraceTitle>
    </TraceLine>
    <TraceLine status="error">
      <TraceTitle>Build failed</TraceTitle>
      <TraceDescription>failed</TraceDescription>
    </TraceLine>
  </Trace>
);

export const Disclosure = () => (
  <TraceCollapsible>
    <TraceCollapsibleTrigger>
      <TraceLine>
        <TraceTitle>Worked for 12s</TraceTitle>
      </TraceLine>
    </TraceCollapsibleTrigger>
    <TraceCollapsibleContent keepMounted={false}>Collapsed content is unmounted until opened.</TraceCollapsibleContent>
  </TraceCollapsible>
);

export const MarkerVariants = () => (
  <div className="flex max-w-md flex-col gap-3">
    <Marker variant="separator">
      <MarkerContent>Earlier messages</MarkerContent>
    </Marker>
    <Marker>
      <MarkerIcon>
        <ArrowLeftRight />
      </MarkerIcon>
      <MarkerContent>Handed off</MarkerContent>
    </Marker>
  </div>
);
