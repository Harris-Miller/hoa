import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { Workstream } from '@lib/ui';
import {
  ConfirmSessionDeleteDialog,
  createWorkstreamAtomFn,
  cwdCaption,
  effectiveCwdOf,
  handoffRowsOf,
  nestHandoffTargetsAtom,
  PanelHeader,
  renameWorkstreamAtomFn,
  selectedAtom,
  selectedSessionLaunchTargetAtom,
  sessionEntryKey,
  SessionHistoryRow,
  showArchivedSettingAtom,
  ShowArchivedToggle,
  unifiedSessionHistoryAtom,
  useSessionDeleteRequest,
  visibleSessionHistoryAtom,
  workstreamsAtom,
} from '@lib/ui';
import { Button } from '@lib/ui/ui/button';
import { PanelLeftClose, Plus } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';

import { AppTitle } from '../sessionsLeftPanel/AppTitle.tsx';
import { PageTitle } from '../sessionsLeftPanel/PageTitle.tsx';
import { WorkstreamDialog } from './WorkstreamDialog.tsx';
import { WorkstreamMenu } from './WorkstreamMenu.tsx';

/** The Workstreams Page's contents of the shared left panel. */
export const WorkstreamsLeftPanel: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly onClose: () => void;
}> = ({ onClientError, onClose }) => {
  const { clearDeleteTarget, deleteTarget, requestDelete } = useSessionDeleteRequest(onClientError);
  const workstreams = useAtomValue(workstreamsAtom);
  const history = useAtomValue(visibleSessionHistoryAtom);
  const nestHandoffs = useAtomValue(nestHandoffTargetsAtom);
  const allHistory = useAtomValue(unifiedSessionHistoryAtom);
  const showArchived = useAtomValue(showArchivedSettingAtom);
  const selected = useAtomValue(selectedAtom);
  const selectedLaunchTarget = useAtomValue(selectedSessionLaunchTargetAtom);
  const createWorkstream = useAtomSet(createWorkstreamAtomFn, { mode: 'promise' });
  const renameWorkstream = useAtomSet(renameWorkstreamAtomFn, { mode: 'promise' });
  const [dialog, setDialog] = useState<{ readonly workstream: Workstream | undefined } | undefined>();

  const byKey = new Map(history.map(entry => [sessionEntryKey(entry), entry]));
  const shown = workstreams.filter(ws => showArchived || !ws.archived);

  return (
    <>
      <PanelHeader
        beforeClose={<ShowArchivedToggle />}
        closeAriaLabel="Close workstreams panel"
        closeIcon={PanelLeftClose}
        onClose={onClose}
        title={<AppTitle />}
      />
      <PageTitle>Workstreams</PageTitle>
      <div className="flex shrink-0 flex-col px-2 pt-2">
        <Button
          className="justify-start"
          onClick={() => {
            setDialog({ workstream: undefined });
          }}
          variant="ghost"
        >
          <Plus aria-hidden />
          New Workstream
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {shown.map(ws => {
          const rows = handoffRowsOf(
            ws.sessions.flatMap(session => {
              const entry = byKey.get(sessionEntryKey(session));
              return entry === undefined ? [] : [entry];
            }),
            allHistory,
            nestHandoffs,
          );
          return (
            <div className={ws.archived ? 'pb-2 opacity-60' : 'pb-2'} key={ws.id}>
              <div className="flex items-center gap-2 pt-2 pr-2 pl-4">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                  {ws.name}
                  {ws.archived ? ' (archived)' : ''}
                </span>
                <WorkstreamMenu
                  onClientError={onClientError}
                  onEdit={() => {
                    setDialog({ workstream: ws });
                  }}
                  ws={ws}
                />
              </div>
              <div className="pl-4">
                {rows.map(({ caption, depth, entry }) => (
                  <SessionHistoryRow
                    caption={[cwdCaption(effectiveCwdOf(entry)), caption]
                      .filter(part => part !== undefined && part !== '')
                      .join(' · ')}
                    depth={depth}
                    entry={entry}
                    key={sessionEntryKey(entry)}
                    onClientError={onClientError}
                    onDeleteRequest={requestDelete}
                    selected={
                      selected?._tag === 'Session' &&
                      selected.sessionId === entry.sessionId &&
                      selectedLaunchTarget === entry.launchTarget
                    }
                    workstream={{ archived: ws.archived }}
                  />
                ))}
              </div>
              {rows.length === 0 ? (
                <p className="pl-6 text-xs text-muted-foreground">
                  No sessions. Start one, or adopt one from the Sessions Page.
                </p>
              ) : null}
            </div>
          );
        })}
      </div>

      {dialog === undefined ? null : (
        <WorkstreamDialog
          onClose={() => {
            setDialog(undefined);
          }}
          onSubmit={name => {
            const { workstream } = dialog;
            (workstream === undefined ? createWorkstream(name) : renameWorkstream({ id: workstream.id, name })).catch(
              onClientError,
            );
            setDialog(undefined);
          }}
          workstream={dialog.workstream}
        />
      )}
      <ConfirmSessionDeleteDialog onCancel={clearDeleteTarget} onClientError={onClientError} target={deleteTarget} />
    </>
  );
};
