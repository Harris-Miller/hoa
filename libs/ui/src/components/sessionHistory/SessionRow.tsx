import type { FC, FocusEventHandler, ReactNode } from 'react';

import { cn } from '#ui/hoa/cn';

/**
 * Layout shell of a Session History row: a selectable, activatable card with a leading control, agent icon, title area,
 * badges and a trailing actions slot that appears on hover or focus (or stays visible while `actionsPinned`).
 * `depth` indents a nested row (Handoff targets under their source).
 */
export const SessionRow: FC<{
  readonly actions?: ReactNode;
  readonly actionsPinned?: boolean;
  readonly ariaLabel?: string;
  readonly badges?: ReactNode;
  readonly children: ReactNode;
  readonly depth?: number;
  readonly highlighted?: boolean;
  readonly icon: ReactNode;
  readonly leading?: ReactNode;
  readonly onActivate: () => void;
  readonly onBlurCapture?: FocusEventHandler<HTMLElement>;
  readonly onFocusCapture?: FocusEventHandler<HTMLElement>;
  readonly selected: boolean;
  readonly unavailable?: boolean;
}> = ({
  actions,
  actionsPinned = false,
  ariaLabel,
  badges,
  children,
  depth = 0,
  highlighted = false,
  icon,
  leading,
  onActivate,
  onBlurCapture,
  onFocusCapture,
  selected,
  unavailable = false,
}) => (
  <li
    className="m-0 list-none p-0"
    onBlurCapture={onBlurCapture}
    onFocusCapture={onFocusCapture}
    style={{ paddingLeft: depth * 16 }}
  >
    <div
      aria-disabled={unavailable}
      aria-label={ariaLabel}
      className={cn(
        'group/row flex w-full cursor-pointer items-center gap-1.5 overflow-hidden border-l-2 py-1 pr-2 pl-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset',
        selected ? 'border-primary bg-muted' : 'border-transparent hover:bg-muted/60',
        highlighted && 'outline-2 -outline-offset-2 outline-primary',
        unavailable && 'cursor-default opacity-55',
      )}
      onClick={onActivate}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onActivate();
        }
      }}
      role="button"
      tabIndex={0}
    >
      {leading}
      {icon}
      {children}
      {badges}
      {actions === undefined ? null : (
        <div
          className={cn(
            'shrink-0 opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100',
            actionsPinned && 'opacity-100',
          )}
        >
          {actions}
        </div>
      )}
    </div>
  </li>
);
