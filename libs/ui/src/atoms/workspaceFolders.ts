import { isUsablePhase } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { BackendHarnessSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { MOUNTED_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { stripSessionPendings } from '@lib/orchestration/harness/harnessStateTransitions';
import { Effect } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { hubSessionModeAtom } from '../host/hubControl.ts';
import { sessionListScopeFromPaths } from '../host/sessionListScope.ts';
import { firstFolderPath, sessionsMatchingSessionCwd } from '../host/sessionsMatchingSessionCwd.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { syncWindowProject, windowProjectFolderAtom, windowProjectIdAtom } from './projectsState.atoms.ts';
import { sessionHistorySearchAtom } from './sessionHistorySearch.atoms.ts';
import { deactivateSession, SessionCloseBlocked } from './sessionLifecycle.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { isChild } from './spawnedSubagent/index.ts';
import { hydrateTrackedSessions } from './trackedSessions/index.ts';
import {
  clearSelectedIfMissing,
  discardVirtual,
  editVirtual,
  ensureVirtual,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';
import { workspaceDirectoriesAtom, workspaceFileAtom, workspaceFolderPathsAtom } from './workspaceFolderPaths.atoms.ts';
import { resolveWindowProjectFolder } from './workspaceProject.ts';

/** The Workspace folders: file-scheme paths and, for a saved workspace, its workspace file. */
export interface WorkspaceFolders {
  readonly paths: readonly string[];
  readonly workspaceFile?: string;
}

const stripPendingOnMatched = (
  registry: AtomRegistry.AtomRegistry,
  matches: readonly { readonly launchTarget: AgentLaunchTarget; readonly sessionId: string }[],
): void => {
  const byTarget = new Map<AgentLaunchTarget, string[]>();
  for (const match of matches) {
    const list = byTarget.get(match.launchTarget) ?? [];
    list.push(match.sessionId);
    byTarget.set(match.launchTarget, list);
  }
  for (const [launchTarget, sessionIds] of byTarget) {
    updateHarnessSnapshot(registry, launchTarget, current => stripSessionPendings(current, sessionIds));
  }
};

const clearSelectedIfMatched = (
  registry: AtomRegistry.AtomRegistry,
  matches: readonly { readonly sessionId: string }[],
): void => {
  const selected = registry.get(selectedAtom);
  if (selected?._tag === 'Session' && matches.some(match => match.sessionId === selected.sessionId)) {
    registry.set(selectedAtom, undefined);
  }
};

/** Re-point the Virtual session at the new first folder, or drop it when there is none. */
const repointVirtual = (registry: AtomRegistry.AtomRegistry, cwd: string | undefined) =>
  cwd === undefined ? discardVirtual(registry) : ensureVirtual(registry, { cwd, patchCwdIfSelectedVirtual: true });

const anyBackendUsable = (getSnapshot: (launchTarget: AgentLaunchTarget) => BackendHarnessSnapshot): boolean =>
  MOUNTED_AGENT_LAUNCH_TARGETS.some(launchTarget => isUsablePhase(getSnapshot(launchTarget).phase));

const storeWorkspaceFolders = (
  registry: AtomRegistry.AtomRegistry,
  { paths, workspaceFile }: WorkspaceFolders,
): void => {
  registry.set(workspaceFolderPathsAtom, paths);
  registry.set(workspaceFileAtom, workspaceFile);
};

const applyWorkspaceFolders = (registry: AtomRegistry.AtomRegistry, folders: WorkspaceFolders): void => {
  storeWorkspaceFolders(registry, folders);
  const { paths } = folders;
  const scope = sessionListScopeFromPaths(paths);
  registry.set(sessionListScopeAtom, scope);
  registry.set(windowProjectIdAtom, undefined);
  registry.set(windowProjectFolderAtom, undefined);
  syncWindowProject(registry, scope);
};

/** Apply the initial folder paths and ensure the Virtual session for the first folder. */
export const bootWorkspaceFolders = Effect.fn('bootWorkspaceFolders')(function* (
  registry: AtomRegistry.AtomRegistry,
  folders: WorkspaceFolders,
) {
  applyWorkspaceFolders(registry, folders);
  yield* resolveWindowProjectFolder(registry);
  const cwd = firstFolderPath(folders.paths);
  if (cwd !== undefined && (!registry.get(hubSessionModeAtom) || registry.get(selectedAtom) === undefined)) {
    // The ensure verb rebinds when Ready already fired; a sync blob seed alone can miss Bind.
    yield* ensureVirtual(registry, { cwd, fallback: registry.get(hubSessionModeAtom) }).pipe(Effect.ignore);
  }
});

/**
 * Handle a Workspace folders change after the first Result was applied.
 * - Same first folder: store the folders; Active sessions stay up. A Virtual blob on that cwd takes the new Additional
 *   directories and workspace file (a changed set tears down and rebinds its Bound session); the next create uses them.
 * - First folder changed, no ready backend: apply the folders and re-point Virtual.
 * - First folder changed, a backend ready: cancel prompts and deactivate sessions on the previous cwd,
 *   strip pendings, clear Selected, apply the folders, re-point Virtual, hydrate the new Workspace cwd's Tracked sessions.
 */
export const handleWorkspaceFoldersChanged = Effect.fn('handleWorkspaceFoldersChanged')(function* (
  registry: AtomRegistry.AtomRegistry,
  nextFolders: WorkspaceFolders,
) {
  const nextPaths = nextFolders.paths;
  const previousPaths = registry.get(workspaceFolderPathsAtom);
  const previousSessionCwd = firstFolderPath(previousPaths);
  const nextSessionCwd = firstFolderPath(nextPaths);

  if (previousSessionCwd === nextSessionCwd) {
    storeWorkspaceFolders(registry, nextFolders);
    const virtual = registry.get(virtualSessionAtom);
    if (nextSessionCwd !== undefined && virtual?.cwd === nextSessionCwd) {
      const { additionalDirectories, workspaceFile } = registry.get(workspaceDirectoriesAtom);
      yield* editVirtual(registry, { additionalDirectories: additionalDirectories ?? [], workspaceFile });
    }
    return;
  }

  registry.set(sessionHistorySearchAtom, { scope: nextSessionCwd, query: '' });
  applyWorkspaceFolders(registry, nextFolders);
  yield* resolveWindowProjectFolder(registry);

  if (registry.get(hubSessionModeAtom)) {
    // Workspace navigation changes this window's scope. Other attached windows continue to hold the old Sessions.
    yield* repointVirtual(registry, nextSessionCwd);
    return;
  }

  const getSnapshot = (launchTarget: AgentLaunchTarget) => registry.get(backendHarnessSnapshotAtom(launchTarget));
  if (!anyBackendUsable(getSnapshot)) {
    yield* repointVirtual(registry, nextSessionCwd);
    return;
  }

  const matches = sessionsMatchingSessionCwd(getSnapshot, previousSessionCwd, (launchTarget, sessionId) =>
    isChild(registry, { launchTarget, sessionId }),
  );
  const blocked = new Set<(typeof matches)[number]>();
  for (const match of matches) {
    yield* deactivateSession(registry, { launchTarget: match.launchTarget, sessionId: match.sessionId }).pipe(
      Effect.tapError(error =>
        Effect.sync(() => {
          if (error instanceof SessionCloseBlocked) blocked.add(match);
        }),
      ),
      Effect.ignore,
    );
  }

  // A blocked close left the Session as it was: its pending Rewind and selection stay.
  const closed = matches.filter(match => !blocked.has(match));
  stripPendingOnMatched(registry, closed);
  clearSelectedIfMatched(registry, closed);
  yield* repointVirtual(registry, nextSessionCwd);
  if (nextSessionCwd !== undefined) {
    yield* Effect.forEach(
      MOUNTED_AGENT_LAUNCH_TARGETS,
      launchTarget => hydrateTrackedSessions(registry, launchTarget),
      { discard: true },
    );
  }
  clearSelectedIfMissing(registry);
});
