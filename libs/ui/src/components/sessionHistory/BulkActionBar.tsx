import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';

import { archiveCapableLaunchTargetsAtom } from '../../atoms/backendState.atoms.ts';
import {
  archiveSessionsAtomFn,
  confirmSessionDeleteAtom,
  deleteSessionAtomFn,
  unarchiveSessionsAtomFn,
} from '../../atoms/boundHarnessAtoms.ts';
import { partitionForBulk } from './bulkSelection.ts';
import { ConfirmBulkSessionDeleteDialog } from './ConfirmBulkSessionDeleteDialog.tsx';
import { noopClientError } from './noopClientError.ts';
import type { BulkSessionSelection } from './useBulkSessionSelection.ts';

const targetOf = ({ launchTarget, sessionId }: UnifiedHistoryEntry) => ({ launchTarget, sessionId });

/** Selection count, Select all / Clear, and the Bulk actions that fit the selection (a count of 0 hides that action). */
export const BulkActionBarView: FC<{
  readonly archivableCount: number;
  readonly onArchive: () => void;
  readonly onClear: () => void;
  readonly onDelete: () => void;
  /** Present on a host that can move sessions (desktop). */
  readonly onMove?: (() => void) | undefined;
  readonly onSelectAll: () => void;
  readonly onUnarchive: () => void;
  readonly selectedCount: number;
  readonly unarchivableCount: number;
}> = ({
  archivableCount,
  onArchive,
  onClear,
  onDelete,
  onMove,
  onSelectAll,
  onUnarchive,
  selectedCount,
  unarchivableCount,
}) => (
  <div className="flex flex-wrap items-center gap-1 px-3 py-1">
    <span className="mr-auto text-sm">{selectedCount} selected</span>
    <Button onClick={onSelectAll} size="sm" variant="ghost">
      Select all
    </Button>
    <Button disabled={selectedCount === 0} onClick={onClear} size="sm" variant="ghost">
      Clear
    </Button>
    {archivableCount > 0 ? (
      <Button onClick={onArchive} size="sm" variant="outline">
        Archive ({archivableCount})
      </Button>
    ) : null}
    {unarchivableCount > 0 ? (
      <Button onClick={onUnarchive} size="sm" variant="outline">
        Unarchive ({unarchivableCount})
      </Button>
    ) : null}
    {selectedCount > 0 && onMove !== undefined ? (
      <Button onClick={onMove} size="sm" variant="outline">
        Move sessions…
      </Button>
    ) : null}
    {selectedCount > 0 ? (
      <Button onClick={onDelete} size="sm" variant="destructive">
        Delete ({selectedCount})
      </Button>
    ) : null}
  </div>
);

/** Shown while Bulk select is active: runs the Bulk actions, each of which then leaves Bulk select. */
export const BulkActionBar: FC<{
  readonly onClientError?: (error: unknown) => void;
  /** Adds Move sessions; the caller owns the preview and leaving Bulk select. */
  readonly onMove?: (entries: readonly UnifiedHistoryEntry[]) => void;
  readonly selection: BulkSessionSelection;
}> = ({ onClientError = noopClientError, onMove, selection }) => {
  const archiveSessions = useAtomSet(archiveSessionsAtomFn, { mode: 'promise' });
  const unarchiveSessions = useAtomSet(unarchiveSessionsAtomFn, { mode: 'promise' });
  const deleteSession = useAtomSet(deleteSessionAtomFn, { mode: 'promise' });
  const confirmSessionDelete = useAtomValue(confirmSessionDeleteAtom);
  const archiveCapable = useAtomValue(archiveCapableLaunchTargetsAtom);
  const [confirmingDelete, setConfirmingDelete] = useState<readonly UnifiedHistoryEntry[]>([]);

  if (!selection.active) return null;

  const { all, archivable, unarchivable } = partitionForBulk(selection.selectedEntries, entry =>
    archiveCapable.has(entry.launchTarget),
  );

  const runDelete = (entries: readonly UnifiedHistoryEntry[]) => {
    Promise.allSettled(entries.map(entry => deleteSession(targetOf(entry)))).then(results => {
      const rejected = results.find(result => result.status === 'rejected');
      if (rejected !== undefined) onClientError(rejected.reason);
    }, onClientError);
    selection.toggleMode();
  };

  return (
    <>
      <BulkActionBarView
        archivableCount={archivable.length}
        onArchive={() => {
          archiveSessions(archivable.map(targetOf)).catch(onClientError);
          selection.toggleMode();
        }}
        onClear={selection.clear}
        onDelete={() => {
          if (confirmSessionDelete) setConfirmingDelete(all);
          else runDelete(all);
        }}
        onMove={
          onMove === undefined
            ? undefined
            : () => {
                onMove(all);
              }
        }
        onSelectAll={selection.selectAll}
        onUnarchive={() => {
          unarchiveSessions(unarchivable.map(targetOf)).catch(onClientError);
          selection.toggleMode();
        }}
        selectedCount={all.length}
        unarchivableCount={unarchivable.length}
      />
      <ConfirmBulkSessionDeleteDialog
        count={confirmingDelete.length}
        onCancel={() => {
          setConfirmingDelete([]);
        }}
        onConfirm={() => {
          runDelete(confirmingDelete);
          setConfirmingDelete([]);
        }}
      />
    </>
  );
};
