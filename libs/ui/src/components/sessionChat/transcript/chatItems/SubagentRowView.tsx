import type { SubagentStatus } from '@lib/orchestration/harness/subagent';
import type { FC, KeyboardEvent, ReactNode } from 'react';
import { useRef } from 'react';

import { SubagentStatusIndicator } from './SubagentStatusIndicator.tsx';

/** Props-only Subagent row (glossary): status, provider icon, name, Model/Effort, running roll-up and activity. */
export const SubagentRowView: FC<{
  readonly action?: ReactNode;
  /** The latest-activity line; its own component so an activity change re-renders only it. */
  readonly activity: ReactNode;
  readonly icon: ReactNode;
  readonly modelEffort?: string;
  readonly name: string;
  readonly onOpen: () => void;
  readonly running: number;
  readonly status: SubagentStatus;
}> = ({ action, activity, icon, modelEffort, name, onOpen, running, status }) => {
  const actionRef = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    // Keys on the nested action (Cancel) belong to it.
    if (event.target instanceof Node && actionRef.current?.contains(event.target) === true) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpen();
    }
  };
  return (
    <div
      className="flex cursor-pointer items-center gap-2 rounded-lg bg-muted px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      onClick={onOpen}
      onKeyDown={onKeyDown}
      role="button"
      tabIndex={0}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          {/* A descendant that needs input wins over this child's own state. */}
          <span className="flex shrink-0">
            <SubagentStatusIndicator status={status} />
          </span>
          <span className="flex shrink-0">{icon}</span>
          <span className="min-w-0 truncate text-sm font-semibold">{name}</span>
          {modelEffort === undefined ? null : (
            <span className="min-w-0 truncate text-xs text-muted-foreground">{modelEffort}</span>
          )}
          {running > 0 ? (
            <span className="shrink-0 truncate text-xs text-muted-foreground">
              {running === 1 ? '1 subagent running' : `${String(running)} subagents running`}
            </span>
          ) : null}
        </div>
        {activity}
      </div>
      {action === undefined ? null : (
        <div
          className="shrink-0"
          onClick={event => {
            event.stopPropagation();
          }}
          onKeyDown={event => {
            event.stopPropagation();
          }}
          ref={actionRef}
          role="presentation"
        >
          {action}
        </div>
      )}
    </div>
  );
};
