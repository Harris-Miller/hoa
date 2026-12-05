/** Import: the only place `session/list` runs. Pages every usable launch target of one cwd and confirms a row into a Tracked session. */
import { Effect, Exit, Schema } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { isUsablePhase, touchHistoryUpdatedAt } from '../host/acpSessionBootstrap.ts';
import type { NormalizedSessionInfo, UnifiedHistoryEntry } from '../host/acpSessionBootstrap.ts';
import { MOUNTED_AGENT_LAUNCH_TARGETS } from '../host/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { closeOnAgent } from '../host/closeOnAgent.ts';
import { dropSessionEntry, upsertIntoSnapshot } from '../host/harnessStateTransitions.ts';
import { withArchived } from '../host/historyEntry.ts';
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
import { normalizeSessionDirectories, omitSessionDirectories } from '../host/sessionDirectories.ts';
import { listSessionsPayload } from '../host/sessionListScope.ts';
import { listSessionsPage } from '../host/sessionRpc.ts';
import type { Selected } from './backendState.atoms.ts';
import {
  backendHarnessSnapshotAtom,
  requireLaunchTargetUsable,
  selectedAtom,
  unifiedSessionHistoryAtom,
} from './backendState.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { activateSession, reopenSession } from './sessionLifecycle.ts';
import { spawnedChildrenSnapshotAtom, wasSpawnedChildIn } from './spawnedSubagent/links.ts';
import { ensureWorkspaceProject } from './trackSession.ts';
import { select } from './virtualSession.atoms.ts';
import { refreshWorkspaceProject, requireProjectReady, resolveProjectIn } from './workspaceFiles.atoms.ts';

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

const sameSelection = (a: Selected | undefined, b: Selected | undefined): boolean =>
  a?._tag === b?._tag && (a?._tag !== 'Session' || (b?._tag === 'Session' && a.sessionId === b.sessionId));

/** The Import-owned leftovers of an unsuccessful confirm: only the sessions-map entry, never a History row or the selection. */
const cleanupImportEntry = (registry: Registry, { launchTarget, sessionId }: SessionTarget) => {
  updateHarnessSnapshot(registry, launchTarget, current =>
    current.sessionHistory.some(entry => entry.sessionId === sessionId) ||
    !(sessionId in current.sessions) ||
    current.sessions[sessionId].status === 'active'
      ? current
      : dropSessionEntry(current, sessionId),
  );
};

const reopenForImport = Effect.fnUntraced(function* (
  registry: Registry,
  input: { readonly launchTarget: AgentLaunchTarget; readonly project: string | undefined; readonly sessionId: string },
  candidate: NormalizedSessionInfo,
) {
  const { launchTarget, project, sessionId } = input;
  const target = { launchTarget, sessionId };
  const initial = registry.get(backendHarnessSnapshotAtom(launchTarget));
  const connection = initial.initializeResult;
  const selectedAtConfirm = registry.get(selectedAtom);

  // Already tracked independently: keep its row and open it the ordinary way (which owns selection and defects).
  if (initial.sessionHistory.some(entry => entry.sessionId === sessionId)) {
    yield* activateSession(registry, target);
    if (registry.get(backendHarnessSnapshotAtom(launchTarget)).sessions[sessionId]?.status !== 'active') {
      return yield* importFailed('The agent could not load this session');
    }
    return;
  }
  if (sessionId in initial.sessions) {
    return yield* importFailed('This session id is already open in the app');
  }

  let committedCwd: string | undefined;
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
          (project !== undefined && resolveProjectIn(registry, project)._tag !== 'Ready')
        ) {
          return false;
        }
        // A row that appeared independently while loading stays as it is.
        if (!current.sessionHistory.some(entry => entry.sessionId === sessionId)) {
          const replay = current.sessions[sessionId].replayInfo;
          const located: NormalizedSessionInfo = {
            ...omitSessionDirectories(candidate),
            ...normalizeSessionDirectories(used.directories),
            cwd: used.cwd,
            sessionId,
          };
          const unarchived = withArchived(located, false);
          const titled = replay?.title === undefined ? unarchived : { ...unarchived, title: replay.title };
          const [historyEntry] =
            replay?.updatedAt === undefined ? [titled] : touchHistoryUpdatedAt([titled], sessionId, replay.updatedAt);
          updateHarnessSnapshot(registry, launchTarget, latest => upsertIntoSnapshot(latest, { historyEntry }));
        }
        committedCwd = used.cwd;
        return true;
      },
    },
  ).pipe(
    Effect.onExit(exit =>
      Effect.sync(() => {
        const foreign = Exit.isSuccess(exit) && (exit.value._tag === 'AlreadyActive' || exit.value._tag === 'Skipped');
        if (!(Exit.isSuccess(exit) && exit.value._tag === 'Activated') && !foreign) {
          cleanupImportEntry(registry, target);
        }
      }),
    ),
  );

  if (result._tag === 'Rejected') {
    yield* closeOnAgent(initial.agentCapabilities, launchTarget, sessionId).pipe(Effect.ignore);
  }
  if (result._tag !== 'Activated' || committedCwd === undefined) {
    return yield* importFailed(
      result._tag === 'Rejected'
        ? 'The connection or project changed while the session loaded'
        : 'The agent could not load this session',
    );
  }
  yield* ensureWorkspaceProject(registry, committedCwd);
  // The user may have moved on while it loaded: only then-unchanged selection follows the import.
  if (sameSelection(registry.get(selectedAtom), selectedAtConfirm)) {
    yield* select(registry, { _tag: 'Session', sessionId });
  }
});

const confirmImport = (
  registry: Registry,
  input: { readonly launchTarget: AgentLaunchTarget; readonly project: string | undefined; readonly sessionId: string },
  candidate: NormalizedSessionInfo,
) => {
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
export const importSession = Effect.fnUntraced(function* (
  registry: Registry,
  arg: { readonly launchTarget: AgentLaunchTarget; readonly sessionId: string },
) {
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
            listSessionsPage(launchTarget, listSessionsPayload(launchTarget, cwd), target.cursor),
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

  /** Opens Import for `cwd`: resets the state and fetches the first page of every usable launch target. */
  const openImportAtomFn = atomRuntime
    .fn(
      Effect.fn('openImportAtomFn', { root: true })(function* (project: string, get: Atom.FnContext) {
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
      Effect.fn('importSessionAtomFn', { root: true })(function* (
        arg: { readonly launchTarget: AgentLaunchTarget; readonly sessionId: string },
        get: Atom.FnContext,
      ) {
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
