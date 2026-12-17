import { Brain, LoaderCircle } from 'lucide-react';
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

/**
 * Agent thinking as one Trace line (shadcn.io Reasoning pattern): "Thinking" (shimmering) while `running`, "Thought"
 * after. Open while running and folded once done unless the reader opened or closed it; a plain line until text arrives.
 */
export const AgentThoughtView: FC<{ readonly running?: boolean; readonly text: string }> = ({
  running = false,
  text,
}) => {
  const [open, setOpen] = useState<boolean>();
  const line = (
    <TraceLine status={running ? 'running' : undefined}>
      <TraceIcon>
        {running ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <Brain />}
      </TraceIcon>
      <TraceTitle>{running ? 'Thinking' : 'Thought'}</TraceTitle>
    </TraceLine>
  );
  return (
    <li className="px-1 py-0.5" data-testid="agent-thought">
      {text.length === 0 ? (
        line
      ) : (
        <TraceCollapsible open={open ?? running} onOpenChange={setOpen}>
          <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
          <TraceCollapsibleContent keepMounted={false}>
            <ChatMarkdown className="min-w-0 text-muted-foreground" text={text} />
          </TraceCollapsibleContent>
        </TraceCollapsible>
      )}
    </li>
  );
};
