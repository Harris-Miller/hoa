import { Brain } from 'lucide-react';
import type { FC } from 'react';

import { ChatMarkdown } from '../markdown/ChatMarkdown.tsx';

export const AgentThoughtView: FC<{ readonly text: string }> = ({ text }) => (
  <li className="flex items-start gap-2 px-1 py-2 text-muted-foreground" data-testid="agent-thought">
    <Brain aria-hidden className="mt-1.5 size-4 shrink-0" />
    <ChatMarkdown className="min-w-0 pt-0.5 text-muted-foreground" text={text} />
  </li>
);
