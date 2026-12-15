/** Settings > Providers > Models: hide models from the pickers and set their order (Hidden model, Model order). */
import { DragDropProvider } from '@dnd-kit/react';
import { isSortable, useSortable } from '@dnd-kit/react/sortable';
import { useAtom, useAtomSet, useAtomValue } from '@effect/atom-react';
import { Cause } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { GripVertical } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';

import { Alert, AlertDescription } from '#ui/shadcn/alert';
import { Button } from '#ui/shadcn/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/shadcn/dialog';
import { Input } from '#ui/shadcn/input';
import { Switch } from '#ui/shadcn/switch';

import { configOptionIndexAtom } from '../../atoms/backendState.atoms.ts';
import { modelPickerPrefsAtom, rescanModelsAtomFn, setModelPickerPrefsAtom } from '../../atoms/boundHarnessAtoms.ts';
import type { AgentLaunchTarget } from '../../host/agentLaunchTarget.ts';
import { advertisedModelChoices } from '../../host/configOptionIndexUi.ts';
import {
  orderedModelIds,
  pruneHidden,
  reorderModels,
  setAllModelsHidden,
  setModelHidden,
} from '../../host/modelPickerPrefs.ts';
import { SettingsGroup as Group, SettingsSectionTitle as SectionTitle } from '../SettingsSection.tsx';

const FILTER_THRESHOLD = 8;

type ModelRowProps = {
  /** Whether this row is being dragged. */
  readonly dragging: boolean;
  /** Ref for the drag handle (dnd-kit); absent on rows that cannot be reordered. */
  readonly handleRef?: (element: Element | null) => void;
  readonly name: string;
  readonly off: boolean;
  readonly onToggle: (checked: boolean) => void;
  readonly reorderable: boolean;
  /** Ref for the row element (dnd-kit); absent on rows that cannot be reordered. */
  readonly rowRef?: (element: Element | null) => void;
  /** The raw model id, shown when it differs from the name. */
  readonly showId: string | undefined;
};

/** One model row: drag handle, name, id and visibility switch. Drag behaviour comes in through the refs. */
const ModelRow: FC<ModelRowProps> = ({ dragging, handleRef, name, off, onToggle, reorderable, rowRef, showId }) => (
  <div
    className={`relative flex items-center gap-2 py-1 pr-4 pl-1 hover:bg-muted ${off ? 'opacity-50' : ''} ${dragging ? 'z-10 bg-popover shadow-lg' : ''}`}
    data-slot="model-row"
    ref={rowRef}
  >
    <div
      aria-label={`Reorder ${name}`}
      className={`flex touch-none ${off ? 'invisible' : 'visible'}`}
      ref={handleRef}
      role="button"
      tabIndex={reorderable ? 0 : -1}
    >
      <GripVertical
        className={`size-4.5 text-muted-foreground/60 ${reorderable ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-not-allowed'}`}
      />
    </div>
    <span className="truncate text-xs">{name}</span>
    {showId === undefined ? null : (
      <span className="truncate font-mono text-xs text-muted-foreground/60">{showId}</span>
    )}
    <div className="flex-1" />
    <Switch
      aria-label={`Show ${name}`}
      checked={!off}
      onCheckedChange={checked => {
        onToggle(checked);
      }}
    />
  </div>
);

type SortableModelRowProps = Pick<ModelRowProps, 'name' | 'onToggle' | 'showId'> & {
  readonly disabled: boolean;
  readonly id: string;
  /** Position among the shown rows. */
  readonly index: number;
};

/** A shown model row wired to dnd-kit: the grip is the only drag handle, and the keyboard sensor works on it. */
const SortableModelRow: FC<SortableModelRowProps> = ({ disabled, id, index, ...row }) => {
  const { handleRef, isDragging, ref } = useSortable({ disabled, id, index });
  return (
    <ModelRow {...row} dragging={isDragging} handleRef={handleRef} off={false} reorderable={!disabled} rowRef={ref} />
  );
};

/** The order to write after `fromId` was dropped on the shown row at `toIndex`; undefined when nothing moved. */
export const orderAfterDrop = (
  advertisedIds: readonly string[],
  order: readonly string[],
  shownIds: readonly string[],
  fromId: string,
  toIndex: number,
): readonly string[] | undefined => {
  const toId = shownIds[toIndex];
  return toId === undefined || toId === fromId ? undefined : reorderModels(advertisedIds, order, fromId, toId);
};

/**
 * Rescan models: probe a fresh provider process and replace the models. A changed catalog restarts the provider and
 * reactivates its sessions, which cancels turns running at that moment (also ones that start during the scan) and ends
 * Spawned child sessions, so the scan only starts after an explicit confirmation. Disabled while it runs; a failure
 * keeps the previous models.
 */
const RescanModels: FC<{ readonly launchTarget: AgentLaunchTarget }> = ({ launchTarget }) => {
  const [result, rescan] = useAtom(rescanModelsAtomFn(launchTarget));
  const [confirming, setConfirming] = useState(false);
  const error = AsyncResult.isFailure(result) ? Cause.squash(result.cause) : undefined;
  const errorTag = (error as { readonly _tag?: string } | undefined)?._tag;
  const notRunning = errorTag === 'BackendNotConnected';
  const restartFailed = errorTag === 'RescanRestartFailed';
  return (
    <>
      <Button
        disabled={result.waiting}
        onClick={() => {
          setConfirming(true);
        }}
        size="sm"
        variant="ghost"
      >
        {result.waiting ? 'Rescanning…' : 'Rescan models'}
      </Button>
      <Dialog onOpenChange={setConfirming} open={confirming}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Rescan models?</DialogTitle>
            <DialogDescription>
              If the rescan finds changes, this provider restarts to use them. Any turn running while it scans may be
              interrupted, and child sessions are ended. Sessions reopen afterwards.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => {
                setConfirming(false);
              }}
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirming(false);
                rescan(undefined);
              }}
            >
              Rescan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {error === undefined ? null : (
        <Alert className="mt-2" variant="destructive">
          <AlertDescription className="text-destructive/90">
            {notRunning
              ? 'This provider is not running. Fix its status above, then rescan.'
              : restartFailed
                ? 'New models were found, but the provider failed to restart, so they are not applied yet and its sessions are inactive. Fix its status above, retry the sessions, then rescan.'
                : 'Could not rescan models. The previous models were kept.'}
          </AlertDescription>
        </Alert>
      )}
    </>
  );
};

export const ProviderModelsSection: FC<{ readonly launchTarget: AgentLaunchTarget }> = ({ launchTarget }) => {
  const index = useAtomValue(configOptionIndexAtom(launchTarget));
  const prefs = useAtomValue(modelPickerPrefsAtom(launchTarget));
  const setPrefs = useAtomSet(setModelPickerPrefsAtom);
  const [filter, setFilter] = useState('');

  const choices = advertisedModelChoices(index);
  const advertisedIds = choices.map(choice => choice.id);
  const byId = new Map(choices.map(choice => [choice.id, choice]));
  const ordered = orderedModelIds(advertisedIds, prefs.order);
  const hidden = new Set(pruneHidden(advertisedIds, prefs.hidden));
  const needle = filter.trim().toLowerCase();
  const filtering = choices.length > FILTER_THRESHOLD && needle.length > 0;
  const matches = (id: string) =>
    !filtering || id.toLowerCase().includes(needle) || (byId.get(id)?.name ?? '').toLowerCase().includes(needle);
  const shownIds = ordered.filter(id => !hidden.has(id) && matches(id));
  const hiddenIds = ordered.filter(id => hidden.has(id) && matches(id));
  const allHidden = hidden.size === choices.length;

  const write = (next: { readonly hidden?: readonly string[]; readonly order?: readonly string[] }) => {
    setPrefs({
      launchTarget,
      prefs: {
        hidden: next.hidden ?? prefs.hidden,
        order: next.order ?? prefs.order,
      },
    });
  };
  const onToggle = (id: string) => (checked: boolean) => {
    write({ hidden: setModelHidden(prefs.hidden, id, !checked) });
  };
  const nameOf = (id: string) => byId.get(id)?.name ?? id;
  const showIdOf = (id: string) => (nameOf(id) !== id ? id : undefined);

  return (
    <>
      <SectionTitle>Models</SectionTitle>
      {choices.length === 0 ? (
        <Group>
          <div className="px-4 py-4">
            <p className="text-sm text-muted-foreground">Models appear after this provider first connects.</p>
            <RescanModels launchTarget={launchTarget} />
          </div>
        </Group>
      ) : (
        <div>
          <div className="mb-2 flex items-center gap-4 px-1">
            {choices.length > FILTER_THRESHOLD ? (
              <Input
                aria-label="Filter models"
                className="w-50"
                onChange={event => {
                  setFilter(event.target.value);
                }}
                placeholder="Filter models"
                value={filter}
              />
            ) : null}
            <span className="text-sm text-muted-foreground">
              {choices.length} models · {hidden.size} hidden
            </span>
            <div className="flex-1" />
            <RescanModels launchTarget={launchTarget} />
            <Button
              disabled={prefs.order.length === 0}
              onClick={() => {
                write({ order: [] });
              }}
              size="sm"
              variant="ghost"
            >
              Reset order
            </Button>
            <Button
              onClick={() => {
                write({ hidden: setAllModelsHidden(advertisedIds, prefs.hidden, !allHidden) });
              }}
              size="sm"
              variant="ghost"
            >
              {allHidden ? 'Enable all' : 'Disable all'}
            </Button>
          </div>
          <div className="max-h-95 overflow-auto rounded-lg border border-solid border-border pb-2">
            <DragDropProvider
              onDragEnd={event => {
                const { source } = event.operation;
                if (event.canceled || !isSortable(source)) {
                  return;
                }
                const next = orderAfterDrop(advertisedIds, prefs.order, shownIds, String(source.id), source.index);
                if (next !== undefined) {
                  write({ order: next });
                }
              }}
            >
              {shownIds.map((id, position) => (
                <SortableModelRow
                  disabled={filtering}
                  id={id}
                  index={position}
                  key={id}
                  name={nameOf(id)}
                  onToggle={onToggle(id)}
                  showId={showIdOf(id)}
                />
              ))}
            </DragDropProvider>
            {hiddenIds.length > 0 ? (
              <span className="block px-4 pt-4 pb-1 text-xs text-muted-foreground">Hidden from picker</span>
            ) : null}
            {hiddenIds.map(id => (
              <ModelRow
                dragging={false}
                key={id}
                name={nameOf(id)}
                off
                onToggle={onToggle(id)}
                reorderable={false}
                showId={showIdOf(id)}
              />
            ))}
          </div>
          {filtering ? <p className="mt-1 px-1 text-xs text-muted-foreground">Clear the filter to reorder.</p> : null}
        </div>
      )}
    </>
  );
};
