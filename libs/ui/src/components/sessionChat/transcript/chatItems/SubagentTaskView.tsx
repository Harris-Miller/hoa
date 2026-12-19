import type { FC } from 'react';

import { ChatMarkdown } from '../markdown/ChatMarkdown.tsx';

/** The instruction the parent gave a subagent at spawn; the child transcript has no user prompt of its own. */
export const SubagentTaskView: FC<{ readonly task: string | undefined }> = ({ task }) =>
  task === undefined || task.trim().length === 0 ? null : (
    <li className="py-2" data-testid="subagent-task">
      <div className="rounded-lg bg-muted px-3 py-2">
        <span className="text-xs font-semibold text-muted-foreground">Task</span>
        <ChatMarkdown text={task} />
      </div>
    </li>
  );
