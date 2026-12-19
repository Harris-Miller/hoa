import { Check } from 'lucide-react';
import type { ComponentProps, FC, KeyboardEvent, ReactNode } from 'react';

import { cn } from '#ui/hoa/cn';

const options = (list: HTMLElement) => Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));

/**
 * A single-select list inside the model picker popover. A popover has no arrow-key navigation, so this adds it:
 * Up/Down/Home/End move focus between `PickerOption` rows; Up from the first row calls `onLeaveStart`.
 */
export const PickerListbox: FC<Omit<ComponentProps<'div'>, 'onKeyDown'> & { readonly onLeaveStart?: () => void }> = ({
  children,
  onLeaveStart,
  ...rest
}) => {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rows = options(event.currentTarget);
    const index = rows.findIndex(row => row === document.activeElement);
    const target =
      event.key === 'ArrowDown'
        ? rows[index + 1]
        : event.key === 'ArrowUp'
          ? rows[index - 1]
          : event.key === 'Home'
            ? rows[0]
            : event.key === 'End'
              ? rows.at(-1)
              : undefined;
    if (!['ArrowDown', 'ArrowUp', 'End', 'Home'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    if (target === undefined) {
      if (event.key === 'ArrowUp') onLeaveStart?.();
      return;
    }
    target.focus();
  };
  return (
    // oxlint-disable-next-line jsx-a11y/interactive-supports-focus -- the options are the focusable parts
    <div onKeyDown={onKeyDown} role="listbox" {...rest}>
      {children}
    </div>
  );
};

/** Focus the first option of the `PickerListbox` that contains or follows `from` (the search box ArrowDown path). */
export const focusFirstOption = (list: HTMLElement | null) => {
  list?.querySelector<HTMLElement>('[role="option"]')?.focus();
};

/**
 * One row of a `PickerListbox`: label, an optional "Recommended" note and a check when selected. `unavailable` greys it
 * and ignores activation but keeps it focusable and hoverable so the description strip still updates.
 */
export const PickerOption: FC<{
  readonly label: ReactNode;
  readonly onBlur?: () => void;
  readonly onFocus?: () => void;
  readonly onMouseEnter?: () => void;
  readonly onMouseLeave?: () => void;
  readonly onSelect: () => void;
  readonly opacity?: number;
  /** The agent suggests this choice (AIR `recommendedValue`). */
  readonly recommended?: boolean;
  readonly selected: boolean;
  /** Tab stop when no row is selected, so the list stays reachable by keyboard (roving tabindex fallback). */
  readonly tabbable?: boolean;
  readonly unavailable?: boolean;
}> = ({
  label,
  onSelect,
  opacity,
  recommended = false,
  selected,
  tabbable = false,
  unavailable = false,
  ...handlers
}) => (
  <div
    {...handlers}
    aria-disabled={unavailable || undefined}
    aria-selected={selected}
    className={cn(
      'flex min-h-7 cursor-default items-center gap-2 rounded-md px-2 py-1 text-xs/relaxed outline-hidden select-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground',
      unavailable && 'opacity-40',
    )}
    onClick={() => {
      if (!unavailable) onSelect();
    }}
    onKeyDown={event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (!unavailable) onSelect();
      }
    }}
    role="option"
    style={opacity === undefined || unavailable ? undefined : { opacity }}
    tabIndex={selected || tabbable ? 0 : -1}
  >
    <span className="flex-1">{label}</span>
    {recommended ? <span className="text-muted-foreground">Recommended</span> : null}
    {selected ? <Check aria-hidden className="size-3.5" /> : null}
  </div>
);
