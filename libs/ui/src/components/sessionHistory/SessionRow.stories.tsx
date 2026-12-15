import { Archive } from 'lucide-react';

import { SessionRow } from './SessionRow.tsx';

const meta = { title: 'Session History/SessionRow' };
export default meta;

const icon = <span className="size-3.5 rounded-full bg-primary" />;
const noop = () => undefined;

export const States = () => (
  <ul className="m-0 w-80 list-none p-0">
    <SessionRow icon={icon} onActivate={noop} selected={false}>
      <span className="line-clamp-2 flex-1">A session title</span>
    </SessionRow>
    <SessionRow icon={icon} onActivate={noop} selected>
      <span className="line-clamp-2 flex-1 font-semibold">The selected session</span>
    </SessionRow>
    <SessionRow depth={2} icon={icon} onActivate={noop} selected={false}>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="line-clamp-2">A nested handoff target</span>
        <span className="truncate text-muted-foreground">Fresh start</span>
      </span>
    </SessionRow>
    <SessionRow
      badges={<Archive aria-label="Archived" className="size-3.5 text-muted-foreground" />}
      icon={icon}
      onActivate={noop}
      selected={false}
    >
      <span className="line-clamp-2 flex-1 opacity-50">An archived session</span>
    </SessionRow>
    <SessionRow icon={icon} onActivate={noop} selected={false} unavailable>
      <span className="line-clamp-2 flex-1">Unavailable: its provider is not ready</span>
    </SessionRow>
    <SessionRow highlighted icon={icon} onActivate={noop} selected={false}>
      <span className="line-clamp-2 flex-1">Highlighted search result</span>
    </SessionRow>
    <SessionRow actions={<button type="button">⋯</button>} actionsPinned icon={icon} onActivate={noop} selected={false}>
      <span className="line-clamp-2 flex-1">Actions pinned while a menu is open</span>
    </SessionRow>
  </ul>
);
