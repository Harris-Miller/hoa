/**
 * Tracked sessions store, owned in one place: the persisted `tracked-sessions.json` per launch target. Hydrates the
 * eligible records into the Backend harness snapshot, upserts every changed Session History row, and removes a
 * record only on an explicit {@link untrackSession}. The persister never deletes: Stop tracking a Project drops rows from
 * memory only, so its records stay dormant in the file until the Project is added again.
 * Every write for a launch target runs through that target's one queue, so an upsert computed before an untrack can never
 * resurrect the removed record.
 *
 * Other app instances share the file; `trackedSessionsWatch.ts` polls it and reconciles Session History with it.
 * `lastWritten` is "what we know is in the file": it tells an external Delete (known, now absent) from a pending local
 * create (unknown) and keeps our own writes from echoing.
 *
 * A malformed file is never overwritten (pins and Projects behave the same). Persistence has no start-guard for it: the
 * upsert fails and is logged, and the file is left as it was.
 */
import { annotateLaunchTargetLogs } from '../host/sessionTelemetry.ts';
import {
  readTrackedSessions,
  removeTrackedSession,
  trackedSessionRows,
  updateTrackedSessions,
  upsertTrackedSessions,
} from '@lib/hoa-home';
import type { TrackedSessionRecord } from '@lib/hoa-home';
import type { HostServices } from '@lib/context-services';
import { Effect, Exit } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import type { HistoryEntry } from '../host/acpSessionBootstrap.ts';
import { decodeHistoryEntry, encodeHistoryEntry } from '../host/historyEntry.ts';
import { toLaunchTarget } from '../host/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { rowInSessionListScope } from '../host/sessionListScope.ts';
import { projectsAtom } from './projects.atoms.ts';
import { workspaceFilesAtom } from './workspaceFiles.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';

import { replaceSessionHistory } from '../host/harnessStateTransitions.ts';

import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';

/** A Session History row as stored: encoded (`historyEntry.ts`), without the live-only `unavailable` marker. */
export const trackedRecordOf = ({ unavailable: _unavailable, ...row }: HistoryEntry): TrackedSessionRecord =>
  encodeHistoryEntry(row);

/** What the store knows per launch target: its write queue and `lastWritten` (sessionId -> {@link fingerprint}). */
export type TargetTracked = { writes: Promise<void>; lastWritten: Map<string, string> };

/** What the persister compares against `lastWritten` for a row: its stored encoding as JSON. */
export const fingerprint = (row: HistoryEntry): string => JSON.stringify(trackedRecordOf(row));

const caches = new Map<AgentLaunchTarget, TargetTracked>();

export const cacheOf = (launchTarget: AgentLaunchTarget): TargetTracked => {
  let cache = caches.get(launchTarget);
  if (cache === undefined) {
    cache = { lastWritten: new Map(), writes: Promise.resolve() };
    caches.set(launchTarget, cache);
  }
  return cache;
};

/**
 * Queues `work` behind every earlier write of the launch target; resolves when it has run. Never rejects: a work item that
 * throws is logged as a warning and the queue carries on.
 */
export const enqueue = (
  launchTarget: AgentLaunchTarget,
  work: (cache: TargetTracked) => Promise<void>,
): Promise<void> => {
  const cache = cacheOf(launchTarget);
  const next = cache.writes
    .then(() => work(cache))
    .catch((cause: unknown) => {
      Effect.runFork(
        Effect.logWarning('tracked sessions write failed', cause).pipe(annotateLaunchTargetLogs(launchTarget)),
      );
    });
  cache.writes = next;
  return next;
};

/** Test/shutdown helper: resolves once every launch target's write queue has drained (including writes queued meanwhile). */
export const settleTrackedSessionWrites = async (): Promise<void> => {
  const pending = [...caches.values()].map(cache => cache.writes);
  await Promise.all(pending);
  if ([...caches.values()].some((cache, i) => cache.writes !== pending[i])) await settleTrackedSessionWrites();
};

/** Forgets what was last written for a launch target: a fresh startup hydration compares against the file again. */
export const resetTrackedSessionWrites = (launchTarget: AgentLaunchTarget): void => {
  cacheOf(launchTarget).lastWritten.clear();
};

/** Desktop records belong to a ready Project; VS Code remains scoped by cwd. */
export const trackedRowInScope = (
  registry: AtomRegistry.AtomRegistry,
  row: { readonly cwd: string; readonly workspaceFile?: string },
): boolean => {
  return rowInSessionListScope(
    registry.get(sessionListScopeAtom),
    registry.get(projectsAtom),
    registry.get(workspaceFilesAtom),
    row,
  );
};

/**
 * Merges eligible Tracked sessions into the launch target's snapshot. Rows already in the snapshot win; stored
 * records are only added. Returns whether the file was read (a malformed file or IO failure is logged, not thrown).
 */
export const hydrateTrackedSessions = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
): Effect.Effect<boolean, never, HostServices> =>
  readTrackedSessions(toLaunchTarget(launchTarget)).pipe(
    Effect.map(document => {
      const stored = trackedSessionRows(document)
        .filter(row => trackedRowInScope(registry, row))
        .map(decodeHistoryEntry);
      const { lastWritten } = cacheOf(launchTarget);
      // Compared against what the persister would write for the row, so a row unchanged since hydrate is not rewritten.
      for (const row of stored) lastWritten.set(row.sessionId, fingerprint(row));
      updateHarnessSnapshot(registry, launchTarget, current => {
        const present = new Set(current.sessionHistory.map(entry => entry.sessionId));
        return replaceSessionHistory(current, [
          ...current.sessionHistory,
          ...stored.filter(row => !present.has(row.sessionId)),
        ]);
      });
      return true;
    }),
    Effect.catchCause(cause =>
      Effect.as(
        Effect.logWarning('tracked sessions hydrate failed', cause).pipe(annotateLaunchTargetLogs(launchTarget)),
        false,
      ),
    ),
  );

/**
 * Upserts a launch target's Session History rows whenever its snapshot changes. Writes are queued and skipped for rows
 * unchanged since they were last written; nothing is ever deleted. Returns the unsubscribe.
 */
export const startTrackedSessionsPersistence = Effect.fn('startTrackedSessionsPersistence')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
) {
  const run = Effect.runPromiseWith(yield* Effect.context<HostServices>());
  const target = toLaunchTarget(launchTarget);
  return registry.subscribe(backendHarnessSnapshotAtom(launchTarget), () => {
    enqueue(launchTarget, cache => {
      const changed = registry
        .get(backendHarnessSnapshotAtom(launchTarget))
        .sessionHistory.map(row => ({ json: fingerprint(row), record: trackedRecordOf(row) }))
        .filter(({ json, record }) => cache.lastWritten.get(record.sessionId) !== json);
      if (changed.length === 0) return Promise.resolve();
      return run(
        upsertTrackedSessions(
          target,
          changed.map(({ record }) => record),
        ).pipe(
          Effect.andThen(
            Effect.sync(() => {
              for (const { json, record } of changed) cache.lastWritten.set(record.sessionId, json);
            }),
          ),
          Effect.catchCause(cause =>
            Effect.logWarning('tracked sessions persist failed', cause).pipe(annotateLaunchTargetLogs(launchTarget)),
          ),
        ),
      );
    });
  });
});

/**
 * Removes one Tracked session's record (Delete), behind any write already queued. Failures are logged, not thrown.
 */
export const untrackSession = Effect.fn('untrackSession')(function* (
  launchTarget: AgentLaunchTarget,
  cwd: string,
  sessionId: string,
) {
  const run = Effect.runPromiseWith(yield* Effect.context<HostServices>());
  yield* Effect.promise(() =>
    enqueue(launchTarget, cache =>
      run(
        removeTrackedSession(toLaunchTarget(launchTarget), cwd, sessionId).pipe(
          Effect.andThen(
            Effect.sync(() => {
              cache.lastWritten.delete(sessionId);
            }),
          ),
          Effect.catchCause(cause =>
            Effect.logWarning('tracked session untrack failed', cause).pipe(annotateLaunchTargetLogs(launchTarget)),
          ),
        ),
      ),
    ),
  );
});

/** Move persisted and live workspace stamps together inside each target's write queue. */
export const restampTrackedSessions = Effect.fn('restampTrackedSessions')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  from: string,
  to: string,
) {
  const run = Effect.runPromiseWith(yield* Effect.context<HostServices>());
  let result: Exit.Exit<void, unknown> = Exit.void;
  yield* Effect.promise(() =>
    enqueue(launchTarget, async cache => {
      result = await run(
        Effect.exit(
          Effect.gen(function* () {
            const written: TrackedSessionRecord[] = [];
            yield* updateTrackedSessions(toLaunchTarget(launchTarget), tracked => ({
              cwds: Object.fromEntries(
                Object.entries(tracked.cwds).map(([cwd, rows]) => [
                  cwd,
                  rows.map(row => {
                    if (row.workspaceFile !== from) return row;
                    const updated = { ...row, workspaceFile: to };
                    written.push(updated);
                    return updated;
                  }),
                ]),
              ),
            }));
            const stored = written.map(decodeHistoryEntry);
            updateHarnessSnapshot(registry, launchTarget, current => {
              const present = new Set(current.sessionHistory.map(row => row.sessionId));
              const eligible = stored.filter(row => trackedRowInScope(registry, row));
              for (const row of stored) {
                if (present.has(row.sessionId) || trackedRowInScope(registry, row)) {
                  cache.lastWritten.set(row.sessionId, fingerprint(row));
                }
              }
              return {
                ...replaceSessionHistory(current, [
                  ...current.sessionHistory.map(row =>
                    row.workspaceFile === from ? { ...row, workspaceFile: to } : row,
                  ),
                  ...eligible.filter(row => !present.has(row.sessionId)),
                ]),
                sessions: Object.fromEntries(
                  Object.entries(current.sessions).map(([id, session]) => [
                    id,
                    session.workspaceFile === from ? { ...session, workspaceFile: to } : session,
                  ]),
                ),
              };
            });
          }),
        ),
      );
    }),
  );
  return yield* result;
});
