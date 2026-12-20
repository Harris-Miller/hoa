import { useAtomValue } from '@effect/atom-react';
import {
  BulkActionBar,
  BulkSelectToggle,
  enabledLaunchTargetPhasesAtom,
  IconTooltipButton,
  isUsablePhase,
  pinnedEntriesAtom,
  selectedSessionIdAtom,
  sessionCwdAtom,
  sessionListScopeAtom,
  sessionsForCwd,
  ShowArchivedToggle,
  ToggleDeveloperPanelButton,
  unifiedSessionHistoryAtom,
  useBulkSessionSelection,
  useSessionHistorySearch,
  visibleSessionHistoryAtom,
  withoutPinned,
} from '@lib/ui';
import { Button } from '@lib/ui/ui/button';
import { useNavigate } from '@tanstack/react-router';
import { Download } from 'lucide-react';
import { lazy, Suspense, useContext, useState } from 'react';
import type { FC } from 'react';

import { CreateVirtualSessionButton } from './CreateVirtualSessionButton.tsx';
import { OnClientErrorContext } from './onClientError.tsx';
import { SessionRows } from './SessionRows.tsx';
import { SettingsButton } from './SettingsButton.tsx';

const ImportSessionsPanel = lazy(() =>
  import('@lib/ui/import-sessions').then(module => ({ default: module.ImportSessionsPanel })),
);

export const SessionHistory: FC = () => {
  const history = useAtomValue(visibleSessionHistoryAtom);
  const unifiedHistory = useAtomValue(unifiedSessionHistoryAtom);
  const pinnedAll = useAtomValue(pinnedEntriesAtom);
  const selectedSessionId = useAtomValue(selectedSessionIdAtom);
  const backendPhases = useAtomValue(enabledLaunchTargetPhasesAtom);
  const sessionCwd = useAtomValue(sessionCwdAtom);
  const listScope = useAtomValue(sessionListScopeAtom);
  const [importing, setImporting] = useState(false);
  const navigate = useNavigate();
  const onClientError = useContext(OnClientErrorContext);

  const noFolder = sessionCwd === undefined || listScope._tag === 'Skip';
  const search = useSessionHistorySearch({
    entries: sessionsForCwd(unifiedHistory, sessionCwd),
    scope: sessionCwd,
    disabled: noFolder,
    onClientError,
    selectedSessionId,
  });
  const anyUsable = backendPhases.some(entry => isUsablePhase(entry.phase));
  // Providers may ignore sessions/list cwd; group/sort like desktop, show only this workspace.
  const workspaceSessions = sessionsForCwd(history, sessionCwd);
  const pinnedSessions = sessionsForCwd(pinnedAll, sessionCwd);
  const sessions = withoutPinned(workspaceSessions, pinnedSessions);
  const bulk = useBulkSessionSelection(workspaceSessions, search.active);

  if (importing && sessionCwd !== undefined) {
    return (
      <div className="h-full min-h-0">
        <Suspense fallback={null}>
          <ImportSessionsPanel
            cwd={sessionCwd}
            onClientError={onClientError}
            onDone={() => {
              setImporting(false);
            }}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 px-2 pb-2">
      <div className="h-panel-header flex shrink-0 items-center gap-1">
        <h2 className="text-base font-semibold">Session History</h2>
        <div className="flex-1" />
        <BulkSelectToggle active={bulk.active} disabled={search.active} onToggle={bulk.toggleMode} />
        <ShowArchivedToggle />
        {noFolder ? null : (
          <IconTooltipButton
            icon={Download}
            label="Import"
            onClick={() => {
              setImporting(true);
            }}
          />
        )}
        <ToggleDeveloperPanelButton />
        <CreateVirtualSessionButton disabled={noFolder} />
        <SettingsButton />
      </div>

      <BulkActionBar onClientError={onClientError} selection={bulk} />
      {search.field}
      {noFolder ? (
        <p className="text-sm text-muted-foreground">Open a workspace folder to create and list sessions.</p>
      ) : search.active ? (
        <div className="min-h-0 flex-1">{search.results}</div>
      ) : workspaceSessions.length === 0 ? (
        <div className="flex flex-col gap-2 p-2">
          <p className="text-sm text-muted-foreground">
            {anyUsable
              ? 'No sessions yet. Create one to get started, or Import existing ones.'
              : 'No sessions yet. Configure a provider before creating a session.'}
          </p>
          {!anyUsable ? (
            <Button
              onClick={() => {
                navigate({ to: '/settings' }).catch(() => undefined);
              }}
              size="sm"
              variant="outline"
            >
              Open Settings
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto py-1">
          <ul className="p-0">
            <SessionRows
              bulk={bulk}
              pinnedSessions={pinnedSessions}
              selectedSessionId={selectedSessionId}
              sessions={sessions}
            />
          </ul>
        </div>
      )}
    </div>
  );
};
