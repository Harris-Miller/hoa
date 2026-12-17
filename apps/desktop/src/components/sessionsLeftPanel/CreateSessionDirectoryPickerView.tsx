import { Button } from '@lib/ui/ui/button';
import { Checkbox } from '@lib/ui/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@lib/ui/ui/dialog';
import { Input } from '@lib/ui/ui/input';
import { Label } from '@lib/ui/ui/label';
import { ArrowLeft, ChevronDown, ChevronUp, CornerDownLeft, Folder } from 'lucide-react';
import { useId } from 'react';
import type { FC, KeyboardEvent, RefObject } from 'react';

import { PARENT_DIR_ENTRY } from '../../acp/sessionDirectoryBrowser.ts';

const Keycap: FC<{ readonly label: string }> = ({ label }) => (
  <kbd className="bg-muted text-muted-foreground rounded border px-1.5 font-mono text-xs leading-5">{label}</kbd>
);

/** Presentational directory picker: a path input, the matching directories, and the footer actions. The owner holds all state. */
export const CreateSessionDirectoryPickerView: FC<{
  readonly allowWorkspaceFile: boolean;
  readonly canConfirm: boolean;
  readonly canGoParent: boolean;
  readonly confirmLabel: string;
  readonly error: string | undefined;
  readonly focusedIndex: number;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly inputValue: string;
  readonly loading: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
  readonly onInputChange: (value: string) => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
  readonly onOpenFinder: () => void;
  readonly onOpenWorkspaceFile: () => void;
  readonly onParent: () => void;
  readonly onRowHover: (index: number) => void;
  readonly onSelectRow: (name: string) => void;
  readonly onShowHiddenChange: (next: boolean) => void;
  readonly rows: readonly string[];
  readonly showHidden: boolean;
  readonly showHiddenShortcutLabel: string;
}> = ({
  allowWorkspaceFile,
  canConfirm,
  canGoParent,
  confirmLabel,
  error,
  focusedIndex,
  inputRef,
  inputValue,
  loading,
  onClose,
  onConfirm,
  onInputChange,
  onKeyDown,
  onOpenFinder,
  onOpenWorkspaceFile,
  onParent,
  onRowHover,
  onSelectRow,
  onShowHiddenChange,
  rows,
  showHidden,
  showHiddenShortcutLabel,
}) => {
  const listId = useId();
  const optionId = (index: number) => `${listId}-option-${String(index)}`;
  const activeId = rows.length === 0 ? undefined : optionId(focusedIndex);
  return (
    // Escape closes through Base UI; an outside press does not, so a stray click cannot lose the browsing position.
    <Dialog
      disablePointerDismissal
      onOpenChange={next => {
        if (!next) onClose();
      }}
      open
    >
      <DialogContent
        className="gap-0 overflow-hidden p-0 sm:max-w-xl"
        initialFocus={inputRef}
        onKeyDown={onKeyDown}
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">Choose a directory</DialogTitle>
        <DialogDescription className="sr-only">
          Type to filter, arrow keys to move, Enter to open a folder.
        </DialogDescription>
        <div className="flex items-center gap-2 border-b px-3 py-2.5">
          <Button
            aria-label="Go to parent directory"
            disabled={!canGoParent || loading}
            onClick={onParent}
            size="icon-sm"
            variant="ghost"
          >
            <ArrowLeft aria-hidden />
          </Button>
          <Input
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded={rows.length > 0}
            aria-label="Directory path"
            className="min-w-0 flex-1 border-0 font-mono text-xs focus-visible:ring-0"
            onChange={event => {
              onInputChange(event.target.value);
            }}
            placeholder="~/…"
            ref={inputRef}
            role="combobox"
            value={inputValue}
          />
          <Button disabled={!canConfirm || loading} onClick={onConfirm} size="sm" variant="outline">
            {confirmLabel}
          </Button>
        </div>
        <div className="h-[360px] overflow-auto px-3 py-2">
          <div className="text-muted-foreground mb-1.5 px-1 text-xs">Directories</div>
          {error === undefined ? null : <p className="text-destructive px-1 text-sm">{error}</p>}
          {loading && rows.length === 0 ? <p className="text-muted-foreground px-1 text-sm">Loading…</p> : null}
          {!loading && error === undefined && rows.length === 0 ? (
            <p className="text-muted-foreground px-1 text-sm">No directories</p>
          ) : null}
          <ul aria-label="Directories" id={listId} role="listbox">
            {rows.map((name, index) => {
              const Icon = name === PARENT_DIR_ENTRY ? CornerDownLeft : Folder;
              return (
                // Options are driven from the combobox input (aria-activedescendant); the click is a pointer shortcut.
                // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
                <li
                  aria-selected={index === focusedIndex}
                  className="hover:bg-muted data-[selected=true]:bg-muted flex w-full cursor-pointer items-center gap-3 rounded-md px-2 py-1.5"
                  data-selected={index === focusedIndex}
                  id={optionId(index)}
                  key={name}
                  onClick={() => {
                    onSelectRow(name);
                  }}
                  onMouseEnter={() => {
                    onRowHover(index);
                  }}
                  role="option"
                >
                  <Icon aria-hidden className="text-muted-foreground size-4 shrink-0" />
                  <span className="truncate font-mono text-sm">{name}</span>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-3 border-t px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1">
              <ChevronUp aria-hidden className="size-4" />
              <ChevronDown aria-hidden className="size-4" />
              Navigate
            </span>
            <span className="flex items-center gap-1">
              <Keycap label="Enter" />
              Open folder
            </span>
            <span className="flex items-center gap-1">
              <Keycap label="Backspace" />
              Back
            </span>
            <span className="flex items-center gap-1">
              <Keycap label="Esc" />
              Close
            </span>
            <span className="flex items-center gap-1">
              <Keycap label={showHiddenShortcutLabel} />
              Show hidden
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Label className="gap-1.5 font-normal">
              <Checkbox
                checked={showHidden}
                disabled={loading || !canConfirm}
                onCheckedChange={checked => {
                  onShowHiddenChange(checked);
                }}
              />
              Show hidden
            </Label>
            {allowWorkspaceFile ? (
              <Button onClick={onOpenWorkspaceFile} size="sm" variant="ghost">
                Open workspace file…
              </Button>
            ) : null}
            <Button onClick={onOpenFinder} size="sm" variant="ghost">
              Open in Finder
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
