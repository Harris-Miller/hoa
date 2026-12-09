import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { Workstream } from '@lib/ui';
import {
  ConfirmSessionDeleteDialog,
  createWorkstreamAtomFn,
  cwdCaption,
  handoffRowsOf,
  LucideMuiIcon,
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
import Box from '@mui/material/Box';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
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
      <Box sx={{ flexShrink: 0, pt: 1, px: 1 }}>
        <ListItemButton
          onClick={() => {
            setDialog({ workstream: undefined });
          }}
          sx={{ borderRadius: 1, py: 0.75 }}
        >
          <ListItemIcon sx={{ color: 'text.secondary', minWidth: 32 }}>
            <LucideMuiIcon fontSize="small" icon={Plus} />
          </ListItemIcon>
          <ListItemText primary="New Workstream" slotProps={{ primary: { variant: 'body2' } }} />
        </ListItemButton>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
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
            <Box key={ws.id} sx={{ opacity: ws.archived ? 0.6 : 1, pb: 1 }}>
              <Stack direction="row" sx={{ alignItems: 'center', gap: 1, pl: 2, pr: 1, pt: 1 }}>
                <Typography noWrap sx={{ flex: 1, fontWeight: 600 }} variant="body2">
                  {ws.name}
                  {ws.archived ? ' (archived)' : ''}
                </Typography>
                <WorkstreamMenu
                  onClientError={onClientError}
                  onEdit={() => {
                    setDialog({ workstream: ws });
                  }}
                  ws={ws}
                />
              </Stack>
              <Box sx={{ pl: 2 }}>
                {rows.map(({ caption, depth, entry }) => (
                  <SessionHistoryRow
                    caption={[cwdCaption(entry.cwd), caption]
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
              </Box>
              {rows.length === 0 ? (
                <Typography color="text.disabled" sx={{ display: 'block', pl: 3 }} variant="caption">
                  No sessions. Start one, or adopt one from the Sessions Page.
                </Typography>
              ) : null}
            </Box>
          );
        })}
      </Box>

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
