import { isUsablePhase, touchHistoryUpdatedAt } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { NormalizedSessionInfo, UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { MOUNTED_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { airRowMetaOf } from '@lib/orchestration/harness/airMeta';
import { closeOnAgent } from '@lib/orchestration/harness/closeOnAgent';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { dropSessionEntry } from '@lib/orchestration/harness/harnessStateTransitions';
import { encodeHistoryEntry, withArchived } from '@lib/orchestration/harness/historyEntry';
import { isRecord } from '@lib/orchestration/harness/isRecord';
import { listSessionsPayload } from '@lib/orchestration/harness/listSessionPages';
import { normalizeSessionDirectories, omitSessionDirectories } from '@lib/orchestration/harness/sessionDirectories';
import { listSessionsPage } from '@lib/orchestration/harness/sessionRpc';
/** Import: owns Session History listing (the only other `session/list` is the warm Antigravity sign-in check). Pages every usable launch target of one cwd and confirms a row into a Tracked session. */
import { Effect, Exit, Schema } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { hubSessionModeAtom, runHubAction } from '../host/hubControl.ts';
import { recordSessionLinkBestEffort } from '../host/hubStore.ts';
import {
  applyImportPage,
  beginImportPage,
  failImportPage,
  importableRows,
  initialImportState,
  resetImportTargetConnection,
  resetImportTargetError,
  targetsWithMorePages,
  unsupportedImportTarget,
} from '../host/importSessions.ts';
import type { ImportState } from '../host/importSessions.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import {
  backendHarnessSnapshotAtom,
  requireLaunchTargetUsable,
  selectedAtom,
  unifiedSessionHistoryAtom,
} from './backendState.atoms.ts';
import {
  activeProjectsAtom,
  projectsAtom,
  windowProjectFolderAtom,
  windowProjectIdAtom,
} from './projectsState.atoms.ts';
import { reopenSession } from './sessionLifecycle.ts';
import type { ReopenResult } from './sessionLifecycle.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { spawnedChildrenSnapshotAtom, wasSpawnedChildIn } from './spawnedSubagent/links.ts';
import { registerPendingCreate } from './trackedSessions/index.ts';
import { select, virtualSessionAtom } from './virtualSession.atoms.ts';
import { refreshWorkspaceProject, requireProjectReady, resolveProjectIn } from './workspaceFiles.atoms.ts';
import { ensureWorkspaceProject } from './workspaceProject.ts';

type Registry = AtomRegistry.AtomRegistry;

/** The Confirm failed: `session/load` did not succeed, so nothing was tracked. */
export class ImportSessionFailed extends Schema.TaggedError<ImportSessionFailed>()('ImportSessionFailed', {
  message: Schema.String,
}) {}

export const importStateAtom = Atom.make<ImportState>(initialImportState(undefined, 0)).pipe(
  Atom.withLabel('importState'),
  Atom.keepAlive,
);

const importFailed = (message: string) => new ImportSessionFailed({ message });

/** Confirms in flight per registry (`launchTarget` + `sessionId`): a second Confirm of the same session is refused. */
const confirming = new WeakMap<Registry, Set<string>>();

type ImportInput = SessionTarget & { readonly project: string | undefined };

/** What is Selected at confirm; a Virtual draft is told apart by its blob id, so a replaced draft counts as moved. */
const captureSelection = (registry: Registry) => ({
  selected: registry.get(selectedAtom),
  virtualId: registry.get(virtualSessionAtom)?.id,
});

const selectionMoved = (registry: Registry, before: ReturnType<typeof captureSelection>): boolean => {
  const now = captureSelection(registry);
  return !(
    now.selected?._tag === before.selected?._tag &&
    (now.selected?._tag !== 'Session' ||
      (before.selected?._tag === 'Session' && now.selected.sessionId === before.selected.sessionId)) &&
    (now.selected?._tag !== 'Virtual' || now.virtualId === before.virtualId)
  );
};

/**
 * Watches the selection from now until `stop`: any change (even one that is later undone) sticks as moved. Edits to the
 * same Virtual draft are not a move; replacing it is.
 */
const trackSelection = (registry: Registry) => {
  const before = captureSelection(registry);
  let moved = false;
  const check = () => {
    moved ||= selectionMoved(registry, before);
  };
  const unsubscribes = [registry.subscribe(selectedAtom, check), registry.subscribe(virtualSessionAtom, check)];
  return {
    moved: () => {
      check();
      return moved;
    },
    stop: () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
    },
  };
};

/** The Project can still take the session: it resolves, and on Desktop it is still in the Projects list. No Project (a plain cwd) always can. */
const projectEligible = (registry: Registry, project: string | undefined): boolean =>
  project === undefined ||
  (resolveProjectIn(registry, project)._tag === 'Ready' &&
    (registry.get(sessionListScopeAtom)._tag !== 'Projects' ||
      registry.get(activeProjectsAtom).some(candidate => candidate.id === project)));

/**
 * The Import-owned leftover of an unsuccessful confirm: its own sessions-map entry on the connection it started on, never
 * an active one, a History row (even an independent one) or the selection. Another connection's entries are not ours.
 */
const cleanupImportEntry = (registry: Registry, { launchTarget, sessionId }: SessionTarget, connection: unknown) => {
  updateHarnessSnapshot(registry, launchTarget, current =>
    current.initializeResult !== connection ||
    !(sessionId in current.sessions) ||
    current.sessions[sessionId].status === 'active'
      ? current
      : dropSessionEntry(current, sessionId),
  );
};

const reopenImported = Effect.fnUntraced(function* (
  registry: Registry,
  input: ImportInput,
  candidate: NormalizedSessionInfo,
  selection: ReturnType<typeof trackSelection>,
) {
  const { launchTarget, project, sessionId } = input;
  const target = { launchTarget, sessionId };
  const initial = registry.get(backendHarnessSnapshotAtom(launchTarget));
  const connection = initial.initializeResult;
  const failed = (result: ReopenResult) =>
    importFailed(
      result._tag === 'Rejected'
        ? 'The connection or project changed while the session loaded'
        : 'The agent could not load this session',
    );

  const tracked = initial.sessionHistory.find(entry => entry.sessionId === sessionId);
  if (tracked !== undefined) {
    // Already tracked independently: keep its row and reopen it the shared way, Selecting only after it loaded.
    const result = yield* reopenSession(registry, { ...target, keepSelection: true });
    if (result._tag !== 'Activated' && result._tag !== 'AlreadyActive') return yield* failed(result);
    // A retry repairs a Project add an earlier interrupted confirm missed.
    yield* Effect.uninterruptible(ensureWorkspaceProject(registry, tracked.cwd));
  } else {
    if (sessionId in initial.sessions) {
      return yield* importFailed('This session id is already open in the app');
    }
    const result = yield* reopenSession(
      registry,
      { ...target, keepSelection: true },
      {
        candidate,
        commit: used => {
          const current = registry.get(backendHarnessSnapshotAtom(launchTarget));
          if (
            !isUsablePhase(current.phase) ||
            current.initializeResult !== connection ||
            current.sessions[sessionId]?.status !== 'activating' ||
            !projectEligible(registry, project)
          ) {
            return false;
          }
          const continuation = ensureWorkspaceProject(registry, used.cwd);
          // A row that appeared independently while loading stays as it is.
          if (current.sessionHistory.some(entry => entry.sessionId === sessionId)) return { continuation };
          const replay = current.sessions[sessionId].replayInfo;
          const unarchived = withArchived(
            {
              ...omitSessionDirectories(candidate),
              ...normalizeSessionDirectories(used.directories),
              cwd: used.cwd,
              sessionId,
            },
            false,
          );
          const titled = replay?.title === undefined ? unarchived : { ...unarchived, title: replay.title };
          const [touched] =
            replay?.updatedAt === undefined ? [titled] : touchHistoryUpdatedAt([titled], sessionId, replay.updatedAt);
          // Imported into the Project it was confirmed in (VS Code: the window's, resolved when the row is written).
          registerPendingCreate(launchTarget, sessionId, {
            origin: 'imported',
            ...(project === undefined ? {} : { projectId: project }),
          });
          const historyEntry = project === undefined ? touched : { ...touched, projectId: project };
          return { continuation: continuation.pipe(Effect.asVoid), historyEntry };
        },
      },
    ).pipe(
      Effect.onExit(exit =>
        Effect.sync(() => {
          const foreign =
            Exit.isSuccess(exit) && (exit.value._tag === 'AlreadyActive' || exit.value._tag === 'Skipped');
          if (!(Exit.isSuccess(exit) && exit.value._tag === 'Activated') && !foreign) {
            cleanupImportEntry(registry, target, connection);
          }
        }),
      ),
    );
    if (result._tag === 'Rejected') {
      // Only the connection that loaded it can close it: after a reconnect the id may be another Session's.
      const current = registry.get(backendHarnessSnapshotAtom(launchTarget));
      if (current.initializeResult === connection && isUsablePhase(current.phase)) {
        yield* closeOnAgent(current.agentCapabilities, launchTarget, sessionId).pipe(Effect.ignore);
      }
    }
    if (result._tag !== 'Activated') return yield* failed(result);
  }
  const { forkSource } = airRowMetaOf(candidate);
  if (forkSource !== undefined) {
    yield* recordSessionLinkBestEffort({
      from: { launchTarget, sessionId: forkSource },
      to: { launchTarget, sessionId },
      kind: 'fork',
    });
  }
  // The user may have moved on while it loaded: only then-unchanged selection follows the import.
  if (!selection.moved()) {
    yield* select(registry, { _tag: 'Session', sessionId });
  }
});

const reopenForImport = (registry: Registry, input: ImportInput, candidate: NormalizedSessionInfo) =>
  Effect.acquireUseRelease(
    Effect.sync(() => trackSelection(registry)),
    selection => reopenImported(registry, input, candidate, selection),
    selection => Effect.sync(selection.stop),
  );

const confirmImport = (registry: Registry, input: ImportInput, candidate: NormalizedSessionInfo) => {
  const { launchTarget, sessionId } = input;
  const key = `${launchTarget}\0${sessionId}`;
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const claimed = confirming.get(registry) ?? new Set<string>();
      confirming.set(registry, claimed);
      if (claimed.has(key)) return false;
      claimed.add(key);
      return true;
    }),
    claimed =>
      claimed
        ? reopenForImport(registry, input, candidate)
        : Effect.fail(importFailed('This session is already being imported')),
    claimed =>
      Effect.sync(() => {
        if (claimed) confirming.get(registry)?.delete(key);
      }),
  );
};

/**
 * Confirm: reopens the session on the agent and commits only on success (ADR 0014): nothing is tracked, persisted, added as
 * a Project or Selected while it loads. A session that is already tracked is just Activated.
 */
export const importSession = Effect.fnUntraced(function* (registry: Registry, arg: SessionTarget) {
  const { launchTarget, sessionId } = arg;
  const blocked = requireLaunchTargetUsable(atom => registry.get(atom), launchTarget);
  if (blocked !== undefined) return yield* blocked;
  const row = registry
    .get(importStateAtom)
    .rows.find(entry => entry.launchTarget === launchTarget && entry.sessionId === sessionId);
  if (row === undefined) {
    return yield* new ImportSessionFailed({ message: 'This session is no longer in the import list' });
  }
  const { launchTarget: _launchTarget, ...listed } = row satisfies UnifiedHistoryEntry;
  // A row imported into a Workspace project is stamped with its file and the other folders, so it groups there.
  const { project } = registry.get(importStateAtom);
  if (!projectEligible(registry, project)) {
    return yield* importFailed('This project is no longer available');
  }
  const resolution = project === undefined ? undefined : resolveProjectIn(registry, project);
  const candidate: NormalizedSessionInfo =
    resolution?._tag === 'Ready'
      ? {
          ...listed,
          ...normalizeSessionDirectories({
            additionalDirectories: resolution.additionalDirectories,
            workspaceFile: resolution.workspaceFile,
          }),
        }
      : listed;
  if (registry.get(hubSessionModeAtom)) {
    const scope = registry.get(sessionListScopeAtom);
    const workspaceProjectId = registry.get(windowProjectIdAtom);
    const workspaceProjectCwd =
      project === undefined && scope._tag === 'Cwd' && scope.cwd === candidate.cwd
        ? (registry.get(projectsAtom).find(known => known.id === workspaceProjectId)?.cwd ??
          registry.get(windowProjectFolderAtom) ??
          scope.cwd)
        : undefined;
    const { _meta, title, updatedAt } = encodeHistoryEntry(candidate);
    yield* runHubAction(registry, {
      op: 'importSession',
      input: {
        launchTarget,
        sessionId,
        cwd: candidate.cwd,
        listed: {
          ...(isRecord(_meta) ? { _meta } : {}),
          ...(title === undefined ? {} : { title }),
          ...(updatedAt === undefined ? {} : { updatedAt }),
        },
        ...(project === undefined ? {} : { projectId: project }),
        ...(workspaceProjectCwd === undefined ? {} : { workspaceProjectCwd }),
        ...(candidate.additionalDirectories === undefined
          ? {}
          : { additionalDirectories: candidate.additionalDirectories }),
        ...(candidate.workspaceFile === undefined ? {} : { workspaceFile: candidate.workspaceFile }),
      },
    });
    return;
  }
  return yield* confirmImport(registry, { launchTarget, project, sessionId }, candidate);
});

/** Rows the open Import lists: not yet tracked (archived tracked ones included) and never a Spawned subagent session, newest Last prompt time first. */
export const importRowsAtom = Atom.make(get => {
  const children = get(spawnedChildrenSnapshotAtom);
  return importableRows(get(importStateAtom), get(unifiedSessionHistoryAtom)).filter(
    ({ launchTarget, sessionId }) => !wasSpawnedChildIn(children, { launchTarget, sessionId }),
  );
}).pipe(Atom.keepAlive);

export const importConnectionsAtom = Atom.make(get =>
  MOUNTED_AGENT_LAUNCH_TARGETS.map(target => {
    const snapshot = get(backendHarnessSnapshotAtom(target));
    return [snapshot.phase, snapshot.initializeResult] as const;
  }),
).pipe(Atom.keepAlive);

export const createImportSessionsAtoms = ({ atomRuntime }: Pick<HostRuntimeBag, 'atomRuntime'>) => {
  /** Fetches the next page of each given target in parallel; one target's failure stays in that target. */
  const loadPages = (get: Atom.FnContext, targets: readonly AgentLaunchTarget[], refreshOnly = false) =>
    Effect.forEach(
      targets,
      launchTarget =>
        Effect.gen(function* () {
          let start = get.registry.get(importStateAtom);
          const { cwd } = start;
          if (cwd === undefined) return;
          const snapshot = get.registry.get(backendHarnessSnapshotAtom(launchTarget));
          if (!isUsablePhase(snapshot.phase)) return;
          const existing = start.targets[launchTarget];
          if (
            refreshOnly &&
            existing.connection === snapshot.initializeResult &&
            (existing.status !== 'idle' || existing.pages !== 0)
          ) {
            return;
          }
          if (start.targets[launchTarget].connection !== snapshot.initializeResult) {
            get.registry.update(importStateAtom, current =>
              resetImportTargetConnection(current, launchTarget, snapshot.initializeResult),
            );
            start = get.registry.get(importStateAtom);
          }
          const target = start.targets[launchTarget];
          if (target.status !== 'idle' && target.status !== 'unsupported') return;
          if (!snapshot.agentCapabilities.sessionList) {
            get.registry.update(importStateAtom, current => unsupportedImportTarget(current, launchTarget));
            return;
          }
          const { generation } = start;
          get.registry.set(importStateAtom, beginImportPage(start, launchTarget));
          const requestTarget = get.registry.get(importStateAtom).targets[launchTarget];
          const exit = yield* Effect.exit(
            Effect.gen(function* () {
              if (!get(hubSessionModeAtom)) {
                return yield* listSessionsPage(launchTarget, listSessionsPayload(launchTarget, cwd), target.cursor);
              }
              const result = yield* runHubAction(get.registry, {
                op: 'listImportSessions',
                input: { launchTarget, cwd, ...(target.cursor === undefined ? {} : { cursor: target.cursor }) },
              });
              if (result.importPage === undefined) {
                return yield* importFailed('The Provider did not return a History page');
              }
              return result.importPage;
            }),
          );
          // An Import opened since this request began owns the state now.
          if (
            get.registry.get(importStateAtom).generation !== generation ||
            get.registry.get(importStateAtom).targets[launchTarget] !== requestTarget
          ) {
            return;
          }
          const currentConnection = get.registry.get(backendHarnessSnapshotAtom(launchTarget));
          if (
            currentConnection.initializeResult !== snapshot.initializeResult ||
            !isUsablePhase(currentConnection.phase)
          ) {
            get.registry.update(importStateAtom, current => resetImportTargetError(current, launchTarget));
            return;
          }
          get.registry.update(importStateAtom, current =>
            Exit.isSuccess(exit)
              ? applyImportPage(current, launchTarget, exit.value)
              : failImportPage(current, launchTarget, 'session/list failed'),
          );
        }),
      { concurrency: 'unbounded', discard: true },
    );

  /** Opens Import for a Project (desktop) or a Workspace cwd (VS Code): resets the state and fetches the first page of every usable launch target. */
  const openImportAtomFn = atomRuntime
    .fn(
      Effect.fn('openImportAtomFn', { root: true })(function* (
        target: string | { readonly cwd: string },
        get: Atom.FnContext,
      ) {
        // VS Code lists its Workspace cwd; its Project is the window's, created when the session is tracked.
        if (typeof target !== 'string') {
          get.registry.update(importStateAtom, current =>
            initialImportState(target.cwd, current.generation + 1, undefined),
          );
          yield* loadPages(get, targetsWithMorePages(get.registry.get(importStateAtom)));
          return;
        }
        const project = target;
        // Only the Session cwd is listed (`session/list` is cwd-only); rows are attributed to `project` when confirmed.
        yield* refreshWorkspaceProject(get.registry, project);
        const { cwd } = yield* requireProjectReady(get.registry, project);
        get.registry.update(importStateAtom, current => initialImportState(cwd, current.generation + 1, project));
        yield* loadPages(get, targetsWithMorePages(get.registry.get(importStateAtom)));
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);

  /** Scrolling near the end: the next page of every target that still has one. */
  const importLoadMoreAtomFn = atomRuntime
    .fn(
      Effect.fn('importLoadMoreAtomFn', { root: true })(function* (_arg: undefined, get: Atom.FnContext) {
        yield* loadPages(get, MOUNTED_AGENT_LAUNCH_TARGETS);
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);

  /** Refresh only targets needing a first page for their current connection. */
  const importRefreshConnectionsAtomFn = atomRuntime
    .fn(
      Effect.fn('importRefreshConnectionsAtomFn', { root: true })(function* (_arg: undefined, get: Atom.FnContext) {
        yield* loadPages(get, MOUNTED_AGENT_LAUNCH_TARGETS, true);
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);

  const importRetryTargetAtomFn = atomRuntime
    .fn(
      Effect.fn('importRetryTargetAtomFn', { root: true })(function* (
        launchTarget: AgentLaunchTarget,
        get: Atom.FnContext,
      ) {
        get.registry.update(importStateAtom, current => resetImportTargetError(current, launchTarget));
        yield* loadPages(get, [launchTarget]);
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);

  /** Closes Import: later pages answered for it are dropped. */
  const closeImportAtomFn = atomRuntime
    .fn((_arg: undefined, get: Atom.FnContext) => {
      get.registry.update(importStateAtom, current => initialImportState(undefined, current.generation + 1));
      return Effect.void;
    })
    .pipe(Atom.keepAlive);

  /** Confirm (see {@link importSession}). */
  const importSessionAtomFn = atomRuntime
    .fn(
      Effect.fn('importSessionAtomFn', { root: true })(function* (arg: SessionTarget, get: Atom.FnContext) {
        return yield* importSession(get.registry, arg);
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);

  return {
    closeImportAtomFn,
    importLoadMoreAtomFn,
    importRefreshConnectionsAtomFn,
    importRetryTargetAtomFn,
    importSessionAtomFn,
    openImportAtomFn,
  };
};
