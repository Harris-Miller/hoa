import { Brain } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';

import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '#ui/trace';

import { ChatMarkdown } from '../markdown/ChatMarkdown.tsx';
import { thoughtPreviewText } from '../workRegion/groupChatItems.ts';

/**
 * Agent thinking as one Trace line. Collapsed, its title is the thought's own first line (truncated); expanded, the
 * title is "Thinking" (shimmering while `running`) or "Thought" and the full text sits beneath. A thought with no text
 * yet is a plain line.
 */
export const AgentThoughtView: FC<{ readonly running?: boolean; readonly text: string }> = ({
  running = false,
  text,
}) => {
  const [open, setOpen] = useState(false);
  const label = running ? 'Thinking' : 'Thought';
  const preview = thoughtPreviewText(text);
  const line = (
    <TraceLine className="w-auto flex-1" status={running ? 'running' : undefined}>
      <TraceIcon>
        <Brain />
      </TraceIcon>
      <TraceTitle>{open || preview.length === 0 ? label : preview}</TraceTitle>
    </TraceLine>
  );
  return (
    <li className="px-1 py-0.5" data-testid="agent-thought">
      {text.length === 0 ? (
        line
      ) : (
        <TraceCollapsible onOpenChange={setOpen} open={open}>
          <TraceCollapsibleTrigger className="w-full">{line}</TraceCollapsibleTrigger>
          <TraceCollapsibleContent keepMounted={false}>
            <ChatMarkdown className="min-w-0 text-muted-foreground" text={text} />
          </TraceCollapsibleContent>
        </TraceCollapsible>
      )}
    </li>
  );
};
