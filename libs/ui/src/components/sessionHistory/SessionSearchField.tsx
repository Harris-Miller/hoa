import { Search, X } from 'lucide-react';
import type { FC, KeyboardEventHandler, Ref } from 'react';

import { Button } from '#ui/button';
import { Input } from '#ui/input';

/** Search box with a leading icon and a Clear button once it has text. `describedBy` names a live status region. */
export const SessionSearchField: FC<{
  readonly ariaLabel: string;
  readonly describedBy?: string;
  readonly disabled?: boolean;
  readonly inputRef?: Ref<HTMLInputElement>;
  readonly onChange: (value: string) => void;
  readonly onClear: () => void;
  readonly onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
  readonly value: string;
}> = ({ ariaLabel, describedBy, disabled = false, inputRef, onChange, onClear, onKeyDown, value }) => (
  <div className="relative">
    <Search
      aria-hidden
      className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
    />
    <Input
      aria-describedby={describedBy}
      aria-label={ariaLabel}
      className="px-7"
      disabled={disabled}
      onChange={event => {
        onChange(event.target.value);
      }}
      onKeyDown={onKeyDown}
      placeholder="Search"
      ref={inputRef}
      value={value}
    />
    {value === '' ? null : (
      <Button
        aria-label="Clear search"
        className="absolute top-1/2 right-1 -translate-y-1/2"
        onClick={onClear}
        size="icon-xs"
        variant="ghost"
      >
        <X aria-hidden />
      </Button>
    )}
  </div>
);
