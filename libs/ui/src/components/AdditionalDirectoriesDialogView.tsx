import { FolderPlus, X } from 'lucide-react';
import type { ComponentProps, FC, Ref } from 'react';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

import { directoryBasename } from '../host/directoryBasename.ts';

/** Presentational Additional directories editor; `AdditionalDirectoriesDialog` owns the list and the host picker. */
export const AdditionalDirectoriesDialogView: FC<{
  /** Ref for the Add directory button, so focus returns to it when the nested picker closes. */
  readonly addButtonRef?: Ref<HTMLButtonElement>;
  /** Whether the host has a directory picker to add with. */
  readonly canAdd: boolean;
  readonly description: string;
  readonly directories: readonly string[];
  /** From `useNestedModal`: where focus lands when the dialog (re)opens. */
  readonly initialFocus?: ComponentProps<typeof DialogContent>['initialFocus'];
  readonly facts?: readonly { readonly label: string; readonly value: string }[];
  readonly onAdd: () => void;
  readonly onCancel: () => void;
  readonly onRemove: (directory: string) => void;
  /** Present when the list has something to go back to. */
  readonly onReset?: () => void;
  readonly onSave: () => void;
  /** False while a nested host picker is up, so Base UI's focus trap does not fight the picker. */
  readonly open: boolean;
  readonly resetting: boolean;
  readonly title: string;
}> = ({
  addButtonRef,
  canAdd,
  description,
  directories,
  facts = [],
  initialFocus,
  onAdd,
  onCancel,
  onRemove,
  onReset,
  onSave,
  open,
  resetting,
  title,
}) => (
  <Dialog
    onOpenChange={next => {
      if (!next) onCancel();
    }}
    open={open}
  >
    <DialogContent
      className="min-h-0 max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-xl"
      {...(initialFocus === undefined ? {} : { initialFocus })}
      showCloseButton={false}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1 text-sm">
        {facts.map(fact => (
          <p key={fact.label}>
            <span className="text-muted-foreground me-1 text-xs">{fact.label}</span>
            <span className="[overflow-wrap:anywhere]">{fact.value}</span>
          </p>
        ))}
        <span className="text-muted-foreground mt-2 text-xs">Additional directories</span>
        {directories.length === 0 ? (
          <span className="text-muted-foreground">None</span>
        ) : (
          directories.map(directory => (
            <div className="flex items-center gap-2" key={directory}>
              <span className="min-w-0 flex-1 truncate" title={directory}>
                {directoryBasename(directory)}
                <span className="text-muted-foreground ms-2 text-xs">{directory}</span>
              </span>
              <Button
                aria-label={`Remove ${directory}`}
                disabled={resetting}
                onClick={() => {
                  onRemove(directory);
                }}
                size="icon-sm"
                variant="ghost"
              >
                <X aria-hidden />
              </Button>
            </div>
          ))
        )}
        {canAdd ? (
          <Button
            className="mt-2 self-start"
            disabled={resetting}
            onClick={onAdd}
            ref={addButtonRef}
            size="sm"
            variant="ghost"
          >
            <FolderPlus aria-hidden />
            Add directory…
          </Button>
        ) : null}
      </div>
      <DialogFooter>
        {onReset === undefined ? null : (
          <Button className="sm:me-auto" disabled={resetting} onClick={onReset} variant="ghost">
            Reset to Project defaults
          </Button>
        )}
        <Button onClick={onCancel} variant="outline">
          Cancel
        </Button>
        <Button disabled={resetting} onClick={onSave}>
          Save
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);
