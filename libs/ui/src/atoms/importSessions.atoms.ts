/** Import: the only place `session/list` runs. Pages every usable launch target of one cwd and confirms a row into a Tracked session. */
import { Effect, Exit, Schema } from 'effect';
import { Atom } from 'effect/reactivity';

import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { isUsablePhase } from '../host/acpSessionBootstrap.ts';
import type { UnifiedHistoryEntry } from '../host/acpSessionBootstrap.ts';
import { MOUNTED_AGENT_LAUNCH_TARGETS } from '../host/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { dropSession } from '../host/harnessStateTransitions.ts';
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
import { normalizeSessionDirectories } from '../host/sessionDirectories.ts';
import { listSessionsPayload } from '../host/sessionListScope.ts';
import { listSessionsPage } from '../host/sessionRpc.ts';

import {
  backendHarnessSnapshotAtom,
  requireLaunchTargetUsable,
  selectedAtom,
  unifiedSessionHistoryAtom,
} from './backendState.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { spawnedChildrenSnapshotAtom, wasSpawnedChildIn } from './spawnedSubagent/links.ts';
import { untrackSession } from './trackedSessions.ts';
import { activateSession } from './sessionLifecycle.ts';
import { trackSession } from './trackSession.ts';
import { refreshWorkspaceProject, requireProjectReady, resolveProjectIn } from './workspaceFiles.atoms.ts';
import { select } from './virtualSession.atoms.ts';

/** The Confirm failed: `session/load` did not succeed, so nothing was tracked. */
export class ImportSessionFailed extends Schema.TaggedError<ImportSessionFailed>()('ImportSessionFailed', {
  message: Schema.String,
}) {}

export const importStateAtom = Atom.make<ImportState>(initialImportState(undefined, 0)).pipe(
  Atom.withLabel('importState'),
  Atom.keepAlive,
);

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

  /**
   * Confirm: loads the session (the normal activation path, which Selects it); only when that succeeds does the session
   * stay tracked. On failure the row is rolled back and explicitly untracked so the persister keeps nothing.
   */
  const importSessionAtomFn = atomRuntime
    .fn(
      Effect.fn('importSessionAtomFn', { root: true })(function* (
        arg: { readonly launchTarget: AgentLaunchTarget; readonly sessionId: string },
        get: Atom.FnContext,
      ) {
        const { launchTarget, sessionId } = arg;
        const blocked = requireLaunchTargetUsable(get, launchTarget);
        if (blocked !== undefined) return yield* blocked;
        const row = get.registry
          .get(importStateAtom)
          .rows.find(entry => entry.launchTarget === launchTarget && entry.sessionId === sessionId);
        if (row === undefined) {
          return yield* new ImportSessionFailed({ message: 'This session is no longer in the import list' });
        }
        const { launchTarget: _launchTarget, ...listed } = row satisfies UnifiedHistoryEntry;
        // A row imported into a Workspace project is stamped with its file and the other folders, so it groups there.
        const { project } = get.registry.get(importStateAtom);
        const resolution = project === undefined ? undefined : resolveProjectIn(get.registry, project);
        const historyEntry =
          resolution?._tag === 'Ready'
            ? {
                ...listed,
                ...normalizeSessionDirectories({
                  additionalDirectories: resolution.additionalDirectories,
                  workspaceFile: resolution.workspaceFile,
                }),
              }
            : listed;
        yield* trackSession(get.registry, launchTarget, historyEntry);

        const activation = yield* Effect.exit(activateSession(get.registry, { launchTarget, sessionId }));
        const session = get.registry.get(backendHarnessSnapshotAtom(launchTarget)).sessions[sessionId];
        if (Exit.isFailure(activation) || session?.status !== 'active') {
          updateHarnessSnapshot(get.registry, launchTarget, current => dropSession(current, sessionId));
          yield* untrackSession(launchTarget, historyEntry.cwd, sessionId);
          const selected = get.registry.get(selectedAtom);
          if (selected?._tag === 'Session' && selected.sessionId === sessionId) {
            yield* select(get.registry, undefined);
          }
          if (Exit.isFailure(activation)) return yield* activation;
          return yield* new ImportSessionFailed({ message: 'The agent could not load this session' });
        }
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
