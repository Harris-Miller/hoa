import { ArrowLeftRight } from 'lucide-react';
import type { FC, ReactNode } from 'react';

import { Marker, MarkerContent, MarkerIcon } from '#ui/marker';
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger } from '#ui/trace';

import type { HandoffMarker } from './workRegion/groupChatItems.ts';

/** Presentational marker: collapsed "Handed off" row expanding to the document; `lineageLink` follows the label. */
export const HandoffMarkerRow: FC<{
  readonly document: string;
  readonly lineageLink?: ReactNode;
}> = ({ document, lineageLink }) => (
  <TraceCollapsible className="gap-1">
    <div className="flex items-center gap-2">
      <TraceCollapsibleTrigger>
        <Marker className="w-auto">
          <MarkerIcon>
            <ArrowLeftRight />
          </MarkerIcon>
          <MarkerContent>Handed off</MarkerContent>
        </Marker>
      </TraceCollapsibleTrigger>
      {lineageLink}
    </div>
    <TraceCollapsibleContent keepMounted={false}>
      <pre className="m-0 font-sans text-sm whitespace-pre-wrap">{document}</pre>
    </TraceCollapsibleContent>
  </TraceCollapsible>
);

/**
 * A turn whose handoff document the Harness accepted: one collapsed row, expanding to the document. `lineageLink`, when
 * given, sits after the label.
 */
export const HandoffMarkerView: FC<{
  readonly lineageLink?: ReactNode;
  readonly marker: HandoffMarker;
}> = ({ lineageLink, marker }) => (
  <li className="px-2 py-1">
    <HandoffMarkerRow document={marker.document} lineageLink={lineageLink} />
  </li>
);
