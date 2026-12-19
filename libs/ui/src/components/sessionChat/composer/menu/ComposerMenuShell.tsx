import { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import type { FC, ReactNode, Ref } from 'react';

import { cn } from '#ui/hoa/cn';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

type RowRefRegistry = {
  readonly register: (index: number, node: HTMLElement | null) => void;
};

const ComposerMenuRowRefContext = createContext<null | RowRefRegistry>(null);

/** DOM id of option `index` in the menu `listboxId`; the editor's `aria-activedescendant` points at it. */
export const composerMenuOptionId = (listboxId: string, index: number): string =>
  `${listboxId}-option-${String(index)}`;

const SHELL_CLASS = 'max-h-80 overflow-auto rounded-lg border bg-popover text-popover-foreground shadow-md';

/** The popover surface shared by the `/` `$` menu and the virtualized `@` menu. */
export const ComposerMenuSurface: FC<{ readonly children: ReactNode; readonly ref?: Ref<HTMLDivElement> }> = ({
  children,
  ref,
}) => (
  <div className={SHELL_CLASS} ref={ref}>
    {children}
  </div>
);

/** Placeholder rows while a listing loads; announced as a status, not as an (empty) listbox. */
export const ComposerMenuLoading: FC = () => (
  <div aria-label="Loading matches" className="flex flex-col gap-1 px-3 py-2" role="status">
    {Array.from({ length: 4 }, (_, index) => (
      <div className="h-7 animate-pulse rounded-md bg-muted" key={index} />
    ))}
  </div>
);

export const ComposerMenuEmpty: FC = () => (
  <div className="px-3 py-2 text-xs text-muted-foreground" role="status">
    No matches
  </div>
);

/** Loading placeholder or empty note, whichever applies; nothing otherwise. The listbox stays mounted beside it. */
export const ComposerMenuStatus: FC<{ readonly empty: boolean; readonly loading: boolean }> = ({ empty, loading }) =>
  loading ? <ComposerMenuLoading /> : empty ? <ComposerMenuEmpty /> : null;

export type ComposerMenuShellProps = {
  readonly children: ReactNode;
  readonly focusedIndex: number;
  readonly itemCount: number;
  readonly label: string;
  readonly listboxId: string;
  readonly loading?: boolean;
  readonly open: boolean;
};

/**
 * The `/` and `$` menu surface. Focus never leaves the editor: the editor points `aria-activedescendant` at the focused
 * option of this listbox and handles the arrow keys, so rows are not focusable and ignore mouse-down.
 */
export const ComposerMenuShell: FC<ComposerMenuShellProps> = ({
  children,
  focusedIndex,
  itemCount,
  label,
  listboxId,
  loading = false,
  open,
}) => {
  const rowRefs = useRef(new Map<number, HTMLElement>());
  // Stable registry so Provider value identity does not churn; register closes over rowRefs.
  const registry = useMemo<RowRefRegistry>(
    () => ({
      register: (index, node) => {
        if (node === null) {
          rowRefs.current.delete(index);
          return;
        }
        rowRefs.current.set(index, node);
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    if (!open || itemCount === 0) {
      return;
    }
    rowRefs.current.get(focusedIndex)?.scrollIntoView({ block: 'nearest' });
  }, [focusedIndex, itemCount, open]);

  if (!open) {
    return null;
  }

  return (
    <ComposerMenuSurface>
      {/* The editor's aria-controls target stays mounted in every state; status text sits beside it. */}
      <ComposerMenuStatus empty={itemCount === 0} loading={loading} />
      <ComposerMenuRowRefContext.Provider value={registry}>
        <div
          aria-busy={loading || undefined}
          aria-label={label}
          className={loading || itemCount === 0 ? undefined : 'p-1'}
          id={listboxId}
          role="listbox"
        >
          {loading ? null : children}
        </div>
      </ComposerMenuRowRefContext.Provider>
    </ComposerMenuSurface>
  );
};

export type ComposerMenuRowProps = {
  readonly index: number;
  readonly itemCount: number;
  readonly listboxId: string;
  readonly onFocusIndexChange: (index: number) => void;
  readonly onSelect: () => void;
  readonly primary: ReactNode;
  readonly secondary?: ReactNode;
  readonly selected: boolean;
  /** Hover text for a row whose secondary text is truncated. */
  readonly tooltip?: string;
};

export const ComposerMenuRow: FC<ComposerMenuRowProps> = ({
  index,
  itemCount,
  listboxId,
  onFocusIndexChange,
  onSelect,
  primary,
  secondary,
  selected,
  tooltip,
}) => {
  const registry = useContext(ComposerMenuRowRefContext);
  const hasSecondary = secondary != null && secondary !== false && secondary !== '';

  const row = (
    // oxlint-disable-next-line jsx-a11y/interactive-supports-focus, jsx-a11y/click-events-have-key-events -- focus stays in the editor (aria-activedescendant); the editor owns the keys
    <div
      aria-posinset={index + 1}
      aria-selected={selected}
      aria-setsize={itemCount}
      className={cn(
        'flex min-h-8 w-full cursor-default items-center rounded-md px-2 py-1 text-xs select-none',
        selected && 'bg-accent text-accent-foreground',
      )}
      id={composerMenuOptionId(listboxId, index)}
      onClick={onSelect}
      onMouseDown={event => {
        // Keep the caret and focus in the editor while a row is chosen with the pointer.
        event.preventDefault();
      }}
      onMouseEnter={() => {
        onFocusIndexChange(index);
      }}
      ref={node => {
        registry?.register(index, node);
      }}
      role="option"
    >
      <div className="w-full truncate">
        <span className={cn('font-mono', hasSecondary && 'mr-2')}>{primary}</span>
        {hasSecondary ? <span className="text-muted-foreground">{secondary}</span> : null}
      </div>
    </div>
  );

  if (tooltip === undefined) {
    return row;
  }
  return (
    <Tooltip>
      <TooltipTrigger delay={400} render={row} />
      <TooltipContent side="left">{tooltip}</TooltipContent>
    </Tooltip>
  );
};
