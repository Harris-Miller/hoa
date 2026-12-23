import { ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Input } from '#ui/input';

import { searchModelRows, splitModelRows } from './modelPickerList.ts';
import type { ModelRow } from './modelPickerList.ts';
import { PickerListbox, PickerOption } from './PickerListbox.tsx';

/** Focus the first option of the `PickerListbox` that contains or follows `from` (the search box ArrowDown path). */
const focusFirstOption = (list: HTMLElement | null) => {
  list?.querySelector<HTMLElement>('[role="option"]')?.focus();
};

/** Left pane: search box, models by name only, Hidden models behind "Show more". */
export const ModelPickerList: FC<{
  readonly currentId: string | undefined;
  readonly onHover: (row: ModelRow | undefined) => void;
  readonly onPick: (row: ModelRow) => void;
  readonly rows: readonly ModelRow[];
  /** The list scrolls past this height instead of growing the popover. */
  readonly maxHeight: number;
  readonly searchPlaceholder: string;
}> = ({ currentId, maxHeight, onHover, onPick, rows, searchPlaceholder }) => {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const searching = query.trim() !== '';
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Rows unmount without `mouseleave` (search, collapse, popover close), so drop the hovered description explicitly.
  useEffect(
    () => () => {
      onHover(undefined);
    },
    [onHover],
  );

  const row = (model: ModelRow) => (
    <PickerOption
      key={`${model.launchTarget ?? ''}:${model.id}`}
      label={model.label}
      onBlur={() => {
        onHover(undefined);
      }}
      onFocus={() => {
        onHover(model);
      }}
      onMouseEnter={() => {
        onHover(model);
      }}
      onMouseLeave={() => {
        onHover(undefined);
      }}
      onSelect={() => {
        onPick(model);
      }}
      opacity={model.hidden ? 0.75 : 1}
      recommended={model.recommended}
      selected={model.id === currentId}
      unavailable={model.disabled}
    />
  );

  const { hidden, shown } = splitModelRows(rows);
  const hits = searching ? searchModelRows(rows, query) : [];

  return (
    <div className="min-w-0">
      <Input
        aria-label="Search models"
        autoFocus
        className="rounded-none border-0 border-b bg-transparent px-4 shadow-none focus-visible:ring-0 dark:bg-transparent"
        onChange={event => {
          setQuery(event.target.value);
          onHover(undefined);
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            focusFirstOption(listRef.current);
          }
        }}
        placeholder={searchPlaceholder}
        ref={searchRef}
        value={query}
      />
      <div className="overflow-y-auto p-1" style={{ maxHeight }}>
        <PickerListbox
          aria-label="Models"
          onLeaveStart={() => {
            searchRef.current?.focus();
          }}
          ref={listRef}
        >
          {searching ? (
            hits.length === 0 ? (
              <div className="px-2 py-2 text-xs text-muted-foreground">No models match</div>
            ) : (
              hits.map(model => row(model))
            )
          ) : (
            <>
              {shown.map(model => row(model))}
              {expanded ? hidden.map(model => row(model)) : null}
            </>
          )}
        </PickerListbox>
        {!searching && hidden.length > 0 ? (
          <Button
            className="w-full justify-start text-muted-foreground"
            onClick={() => {
              setExpanded(!expanded);
              onHover(undefined);
            }}
            size="sm"
            variant="ghost"
          >
            {expanded ? 'Hide more' : `Show more (${hidden.length})`}
            {expanded ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
          </Button>
        ) : null}
      </div>
    </div>
  );
};
