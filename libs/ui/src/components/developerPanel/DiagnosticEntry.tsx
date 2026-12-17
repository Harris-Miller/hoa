import { ChevronRight } from 'lucide-react';
import type { FC, ReactNode } from 'react';

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#ui/collapsible';
import { cn } from '#ui/hoa/cn';

/** Monospace pre-wrapped block used for JSON and error text in the developer panel. */
export const DiagnosticPre: FC<{ readonly children: ReactNode; readonly className?: string }> = ({
  children,
  className,
}) => (
  <pre className={cn('m-0 overflow-auto font-mono text-xs break-all whitespace-pre-wrap', className)}>{children}</pre>
);

/**
 * One collapsible diagnostic row: a disclosure `title` and, outside the disclosure button, an optional `action`
 * (a copy button must not nest inside the button that toggles the row). Closed content is unmounted.
 */
export const DiagnosticEntry: FC<{
  readonly action?: ReactNode;
  readonly children: ReactNode;
  readonly onOpenChange?: (open: boolean) => void;
  readonly open?: boolean;
  readonly title: ReactNode;
}> = ({ action, children, onOpenChange, open, title }) => (
  <Collapsible
    className="rounded-md bg-muted/50"
    {...(open === undefined ? {} : { open })}
    {...(onOpenChange === undefined
      ? {}
      : {
          onOpenChange: next => {
            onOpenChange(next);
          },
        })}
  >
    <div className="flex items-center gap-2 pe-2">
      <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-3 py-2 text-start focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 transition-transform group-data-open/collapsible:rotate-90 motion-reduce:transition-none"
        />
        <span className="flex min-w-0 flex-1 items-center gap-2 font-mono text-xs">{title}</span>
      </CollapsibleTrigger>
      {action}
    </div>
    <CollapsibleContent disableAnimation keepMounted={false}>
      <div className="px-3 pb-2">{children}</div>
    </CollapsibleContent>
  </Collapsible>
);
