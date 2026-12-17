import { cn } from 'cn';
import type { FC, ReactNode } from 'react';

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#ui/collapsible';

/**
 * A collapsible Session History section (Pinned, a Project). `heading` is the toggle; `actions` sit beside it, not
 * inside it, so each is its own button. They appear on hover or focus, or stay while `actionsPinned` (a menu is open).
 */
export const NavSection: FC<{
  readonly actions?: ReactNode;
  readonly actionsPinned?: boolean;
  readonly children: ReactNode;
  readonly dimmed?: boolean;
  readonly expanded: boolean;
  readonly heading: ReactNode;
  readonly icon: ReactNode;
  readonly onExpandedChange: (expanded: boolean) => void;
}> = ({ actions, actionsPinned = false, children, dimmed = false, expanded, heading, icon, onExpandedChange }) => (
  <Collapsible className={cn(dimmed && 'opacity-60')} onOpenChange={onExpandedChange} open={expanded}>
    <div className="group/section flex items-center gap-1 py-1 pr-2 pl-4 hover:bg-muted/60">
      <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm py-0.5 text-left text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
        <span className="inline-flex shrink-0">{icon}</span>
        <span className="min-w-0 flex-1 wrap-anywhere">{heading}</span>
      </CollapsibleTrigger>
      {actions === undefined ? null : (
        <div
          className={cn(
            'flex shrink-0 items-center opacity-0 transition-opacity group-focus-within/section:opacity-100 group-hover/section:opacity-100',
            actionsPinned && 'opacity-100',
          )}
        >
          {actions}
        </div>
      )}
    </div>
    <CollapsibleContent className="pl-4" keepMounted={false}>
      {children}
    </CollapsibleContent>
  </Collapsible>
);
