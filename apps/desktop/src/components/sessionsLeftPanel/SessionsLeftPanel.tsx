import { useAtom, useAtomSet, useAtomValue } from '@effect/atom-react';
import type { Project, UnifiedHistoryEntry } from '@lib/ui';
import {
  activeProjectsAtom,
  BulkActionBar,
  BulkSelectToggle,
  collapsedNavSectionsAtom,
  ConfirmSessionDeleteDialog,
  effectiveCwdOf,
  ensureVirtualSessionAtomFn,
  groupAndSortSessionsForNav,
  IconTooltipButton,
  listedSessionHistoryAtom,
  NavSection,
  navSessionGroupStableKey,
  PanelHeader,
  pinnedEntriesAtom,
  projectLabel,
  projectLabelWithCaption,
  projectsAtom,
  resolveProject,
  selectedSessionIdAtom,
  sessionEntryKey,
  SessionHistoryRow,
  showArchivedAtom,
  ShowArchivedToggle,
  useBulkSessionSelection,
  useSessionDeleteRequest,
  useSessionHistorySearch,
  visibleListedSessionHistoryAtom,
  withoutPinned,
  workspaceFilesAtom,
  workstreamsAvailableAtom,
} from '@lib/ui';
import { Button } from '@lib/ui/ui/button';
import { useNavigate } from '@tanstack/react-router';
import { FolderPlus, PanelLeftClose, Pin, Settings, SquarePen } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { FC } from 'react';

import { UpdatesIndicatorHost } from '../UpdatesIndicatorHost.tsx';
import { AppTitle } from './AppTitle.tsx';
import { NewProjectDialog } from './NewProjectDialog.tsx';
import { PageTitle } from './PageTitle.tsx';
import { ProjectGroup } from './ProjectGroup.tsx';
import { MoveSessionsDialog } from './SessionMoveDialogs.tsx';

const ImportSessionsPanel = lazy(() =>
  import('@lib/ui/import-sessions').then(module => ({ default: module.ImportSessionsPanel })),
);

export const LEFT_PANEL_WIDTH = 400;

/** Never a Project id (a UUID), so it cannot clash with `navSessionGroupStableKey`. */
const PINNED_SECTION_KEY = '__pinned__';

const withKey = (keys: ReadonlySet<string>, key: string, present: boolean): ReadonlySet<string> => {
  const next = new Set(keys);
  if (present) next.add(key);
  else next.delete(key);
  return next;
};

/** A pinned row's caption: the Project it belongs to, else its directory. */
const pinnedCaption =
  (projects: readonly Project[]) =>
  (entry: UnifiedHistoryEntry): string => {
    const project = projects.find(candidate => candidate.id === entry.projectId);
    return project === undefined ? effectiveCwdOf(entry) : projectLabelWithCaption(project, projects);
  };

export const SessionsLeftPanel: FC<{
  readonly onClientError: (error: unknown) => void;
  readonly onClose: () => void;
}> = ({ onClientError, onClose }) => {
  const history = useAtomValue(visibleListedSessionHistoryAtom);
  const listedHistory = useAtomValue(listedSessionHistoryAtom);
  const pinnedEntries = useAtomValue(pinnedEntriesAtom);
  const selectedSessionId = useAtomValue(selectedSessionIdAtom);
  const allProjects = useAtomValue(projectsAtom);
  const activeProjects = useAtomValue(activeProjectsAtom);
  const showArchived = useAtomValue(showArchivedAtom);
  const projects = showArchived ? allProjects : activeProjects;
  const workspaceFiles = useAtomValue(workspaceFilesAtom);
  const workstreamsEnabled = useAtomValue(workstreamsAvailableAtom);
  const ensureVirtualSession = useAtomSet(ensureVirtualSessionAtomFn, { mode: 'promise' });
  const [addingProject, setAddingProject] = useState(false);
  /** The Bulk select sessions being moved; undefined while the Move sessions dialog is closed. */
  const [moving, setMoving] = useState<readonly UnifiedHistoryEntry[] | undefined>();
  /** The Project whose Import replaces the left panel body; undefined while Session History shows. */
  const [importing, setImporting] = useState<{ readonly projectId: string } | undefined>();
  const { clearDeleteTarget, deleteTarget, requestDelete } = useSessionDeleteRequest(onClientError);
  const navigate = useNavigate();
  // Each Workspace project that cannot be resolved is surfaced once as a client error (the group itself shows the reason).
  const reportedErrors = useRef(new Set<string>());
  useEffect(() => {
    const errored = new Map<string, string>();
    for (const project of projects) {
      const resolution = resolveProject(project, workspaceFiles);
      if (resolution._tag === 'Error') errored.set(project.id, resolution.message);
    }
    for (const [projectId, message] of errored) {
      if (!reportedErrors.current.has(projectId)) {
        reportedErrors.current.add(projectId);
        const project = projects.find(candidate => candidate.id === projectId);
        onClientError(
          new Error(
            `Workspace project "${project === undefined ? '' : projectLabel(project)}" cannot be used: ${message}`,
          ),
        );
      }
    }
    // A fixed (or removed) Project reports again if it breaks later.
    for (const project of reportedErrors.current) {
      if (!errored.has(project)) reportedErrors.current.delete(project);
    }
  }, [onClientError, projects, workspaceFiles]);
  const search = useSessionHistorySearch({
    // Search covers every loaded Project's sessions (archived or not), nothing else.
    entries: listedHistory,
    scope: 'desktop',
    onClientError,
    selectedSessionId,
    caption: pinnedCaption(projects),
  });

  // Pinned rows render once, in the Pinned section; a Project group left with no rows keeps its header (and "+").
  const navGroups = groupAndSortSessionsForNav(history, projects).map(group => ({
    ...group,
    sessions: withoutPinned(group.sessions, pinnedEntries),
  }));

  // Exactly the rows the left panel renders (rows behind Show more or a collapsed section stay selectable).
  const bulk = useBulkSessionSelection(
    [...pinnedEntries, ...navGroups.flatMap(group => group.sessions)],
    search.active,
  );
  const rowSelection = (entry: UnifiedHistoryEntry) =>
    bulk.active
      ? {
          checked: bulk.isSelected(entry),
          onToggle: () => {
            bulk.toggle(entry);
          },
        }
      : undefined;
  // Section keys the user collapsed. Held in an atom persisted to localStorage, not in each Accordion, so a section
  // that unmounts and remounts (Show archived, a list refresh) or an app reload keeps its state; only a header click
  // changes it.
  const [collapsedSections, setCollapsedSections] = useAtom(collapsedNavSectionsAtom);
  const sectionExpansion = (key: string) => ({
    expanded: !collapsedSections.has(key),
    onChange: (expanded: boolean) => {
      setCollapsedSections(current => withKey(current, key, !expanded));
    },
  });

  // Group keys whose Show more box shows all rows. Held here so it survives Accordion remounts (accordion collapse,
  // Show archived, a list refresh); resets on reload.
  const [showMoreExpandedGroups, setShowMoreExpandedGroups] = useState<ReadonlySet<string>>(new Set());
  const toggleShowMoreBox = (key: string) => {
    setShowMoreExpandedGroups(current => withKey(current, key, !current.has(key)));
  };

  return (
    <>
      <PanelHeader
        beforeClose={
          <>
            <BulkSelectToggle active={bulk.active} disabled={search.active} onToggle={bulk.toggleMode} />
            <ShowArchivedToggle />
          </>
        }
        closeAriaLabel="Close session history panel"
        closeIcon={PanelLeftClose}
        onClose={onClose}
        title={<AppTitle />}
      />
      {importing === undefined ? (
        <>
          {workstreamsEnabled ? <PageTitle>Sessions</PageTitle> : null}
          <BulkActionBar onClientError={onClientError} onMove={setMoving} selection={bulk} />
          <div className="flex shrink-0 flex-col px-2 pt-2">
            <Button
              className="justify-start"
              onClick={() => {
                ensureVirtualSession(undefined).catch(() => undefined);
              }}
              variant="ghost"
            >
              <SquarePen aria-hidden />
              New Session
            </Button>
            <Button
              className="justify-start"
              onClick={() => {
                setAddingProject(true);
              }}
              variant="ghost"
            >
              <FolderPlus aria-hidden />
              New Project
            </Button>
          </div>
          <div className="pl-2">{search.field}</div>
          <div className={search.active ? 'min-h-0 flex-1 overflow-hidden' : 'min-h-0 flex-1 overflow-auto'}>
            {search.active ? (
              <div className="h-full min-h-0 pl-4">{search.results}</div>
            ) : navGroups.length === 0 && pinnedEntries.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                No Projects yet. Create a Project to see its sessions.
              </p>
            ) : (
              <div className="py-1">
                {pinnedEntries.length > 0 ? (
                  <NavSection
                    expanded={sectionExpansion(PINNED_SECTION_KEY).expanded}
                    heading="Pinned"
                    icon={<Pin className="size-4" />}
                    key={PINNED_SECTION_KEY}
                    onExpandedChange={sectionExpansion(PINNED_SECTION_KEY).onChange}
                  >
                    {pinnedEntries.map(entry => (
                      <SessionHistoryRow
                        caption={pinnedCaption(projects)(entry)}
                        entry={entry}
                        key={sessionEntryKey(entry)}
                        onClientError={onClientError}
                        onDeleteRequest={requestDelete}
                        selected={selectedSessionId === entry.sessionId}
                        selection={rowSelection(entry)}
                      />
                    ))}
                  </NavSection>
                ) : null}
                {navGroups.map(group => {
                  const key = navSessionGroupStableKey(group);
                  return (
                    <ProjectGroup
                      expansion={sectionExpansion(key)}
                      group={group}
                      key={key}
                      onClientError={onClientError}
                      onDeleteRequest={requestDelete}
                      onImport={projectId => {
                        setImporting({ projectId });
                      }}
                      onToggleShowMore={() => {
                        toggleShowMoreBox(key);
                      }}
                      rowSelection={rowSelection}
                      selectedSessionId={selectedSessionId}
                      showAllRows={showMoreExpandedGroups.has(key)}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1">
          <Suspense fallback={null}>
            <ImportSessionsPanel
              onClientError={onClientError}
              projectId={importing.projectId}
              onDone={() => {
                setImporting(undefined);
              }}
            />
          </Suspense>
        </div>
      )}
      {workstreamsEnabled ? null : (
        <>
          <div className="border-t border-solid border-border" />
          <div className="flex shrink-0 items-center gap-1 p-2">
            <IconTooltipButton
              icon={Settings}
              label="Settings"
              onClick={() => {
                navigate({ params: { category: 'general' }, to: '/settings/$category' }).catch(() => undefined);
              }}
            />
            <UpdatesIndicatorHost />
          </div>
        </>
      )}

      {moving === undefined ? null : (
        <MoveSessionsDialog
          entries={moving}
          onClose={() => {
            setMoving(undefined);
          }}
          onMoved={() => {
            setMoving(undefined);
            bulk.toggleMode();
          }}
        />
      )}
      {addingProject ? (
        <NewProjectDialog
          onClientError={onClientError}
          onClose={() => {
            setAddingProject(false);
          }}
        />
      ) : null}
      <ConfirmSessionDeleteDialog onCancel={clearDeleteTarget} onClientError={onClientError} target={deleteTarget} />
    </>
  );
};
