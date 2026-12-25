/**
 * Reading and the verbs that change rows: hydration at startup, the reconcile with what other app instances changed in the
 * hub (add, update, archive flag, remove; without touching Agent state), untrack, restamp and pin. A notification or a
 * (re)connect refetches the complete launch-target snapshot and reconciles with it; a partial list would make unrelated rows
 * look deleted. Everything runs on the launch target's write queue, so it never overtakes a local write's acknowledgement.
 * See `store.ts` for `lastWritten`. Implementation: import `./index.ts` from outside this directory.
 */
import type { HostServices } from '@lib/context-services';
import type { HistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { replaceSessionHistory } from '@lib/orchestration/harness/harnessStateTransitions';
import { annotateLaunchTargetLogs } from '@lib/orchestration/harness/sessionTelemetry';
import type { StoreError, StoreTrackedSession } from '@lib/orchestration/protocol';
import { Effect, Exit, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { hubStore } from '../../host/hubStore.ts';
import {
  backendHarnessSnapshotAtom,
  findLaunchTargetForSessionId,
  selectedAtom,
  showArchivedAtom,
} from '../backendState.atoms.ts';
import { pinnedSessionsAtom, pinsLoadedAtom } from '../pinsState.atoms.ts';
import {
  enqueueEffect,
  fetchSnapshot,
  fingerprint,
  historyEntryOf,
  mirrorPins,
  noteHubRows,
  noteSaved,
  trackedRowInScope,
} from './store.ts';
import type { TrackedPayload } from './store.ts';

/**
 * Merges eligible Tracked sessions into the launch target's snapshot. Rows already in the snapshot win; stored rows are
 * only added. Returns whether the hub was read (a failure is logged, not thrown).
 */
export const hydrateTrackedSessions = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
): Effect.Effect<boolean, never, HostServices> =>
  Effect.gen(function* () {
    let read = false;
    yield* enqueueEffect(launchTarget, cache =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(fetchSnapshot(launchTarget));
        if (Exit.isFailure(exit)) {
          yield* Effect.logWarning('tracked sessions hydrate failed', Redacted.make(exit.cause)).pipe(
            annotateLaunchTargetLogs(launchTarget),
          );
          return;
        }
        const rows = exit.value;
        const stored = rows.map(historyEntryOf).filter(row => trackedRowInScope(registry, launchTarget, row));
        const eligible = new Set(stored.map(row => row.sessionId));
        const existingIds = new Set(
          registry.get(backendHarnessSnapshotAtom(launchTarget)).sessionHistory.map(row => row.sessionId),
        );
        // Compared against what the persister would write for the row, so a row unchanged since hydrate is not rewritten.
        noteHubRows(
          registry,
          launchTarget,
          cache,
          rows.filter(row => !existingIds.has(row.sessionId) || !cache.revisions.has(row.sessionId)),
          {
            trackFingerprints: id => eligible.has(id),
          },
        );
        mirrorPins(registry, launchTarget, rows);
        updateHarnessSnapshot(registry, launchTarget, current => {
          const present = new Set(current.sessionHistory.map(entry => entry.sessionId));
          return replaceSessionHistory(current, [
            ...current.sessionHistory,
            ...stored.filter(row => !present.has(row.sessionId)),
          ]);
        });
        read = true;
      }),
    );
    return read;
  });

const activityByRegistry = new WeakMap<AtomRegistry.AtomRegistry, Map<AgentLaunchTarget, Map<string, number | null>>>();

export type SyncExternalOptions = {
  /** Removes a session Deleted elsewhere from Session History, clearing any selection of it. */
  readonly dropRow: (launchTarget: AgentLaunchTarget, sessionId: string) => Effect.Effect<void>;
};

export type ExternalChanges = {
  /** Rows to add or replace in place (decoded), in file order. */
  readonly upserts: readonly HistoryEntry[];
  /** Session ids to drop (Deleted elsewhere). */
  readonly removals: readonly string[];
  /** Hub rows now known to be in the hub and equal to memory; recorded in `lastWritten` so a later Delete is seen. */
  readonly synced: readonly HistoryEntry[];
};

/**
 * Pure reconcile of the hub's rows with Session History. A hub row equal to `lastWritten` is no
 * external change (protects a pending local edit from a stale read); a memory row known to `lastWritten` but absent from
 * the hub was Deleted elsewhere; unknown memory rows are pending local creates and stay. A row's Project and Reopen cwd
 * are not part of its record, so a move elsewhere is compared apart from it, and applied to a row in memory even when the
 * row no longer belongs on this host (the views scope by Project; an open session keeps running).
 */
export const reconcileExternalTracked = (
  fileRows: readonly HistoryEntry[],
  memory: readonly HistoryEntry[],
  lastWritten: ReadonlyMap<string, string>,
  isEligible: (row: HistoryEntry) => boolean,
): ExternalChanges => {
  const inMemory = new Map(memory.map(row => [row.sessionId, row]));
  const upserts: HistoryEntry[] = [];
  const synced: HistoryEntry[] = [];
  const movedSince = (row: HistoryEntry) => {
    const existing = inMemory.get(row.sessionId);
    return existing !== undefined && (existing.projectId !== row.projectId || existing.reopenCwd !== row.reopenCwd);
  };
  for (const row of fileRows.filter(candidate => movedSince(candidate) || isEligible(candidate))) {
    const existing = inMemory.get(row.sessionId);
    const moved = movedSince(row);
    const json = fingerprint(row);
    const known = lastWritten.get(row.sessionId);
    if (moved && existing !== undefined && known === json) {
      // Only the move is news: keep any edit of the record still waiting to be written.
      const { projectId: _projectId, reopenCwd: _reopenCwd, ...kept } = existing;
      upserts.push({
        ...kept,
        ...(row.projectId === undefined ? {} : { projectId: row.projectId }),
        ...(row.reopenCwd === undefined ? {} : { reopenCwd: row.reopenCwd }),
      });
    } else if (known === json) {
      // Equal to what we know is in the file: no external change.
    } else if (existing === undefined) {
      if (known === undefined) upserts.push(row);
    } else if (moved || fingerprint(existing) !== json) {
      upserts.push(row);
    } else {
      synced.push(row);
    }
  }
  const inFile = new Set(fileRows.map(row => row.sessionId));
  const removals = memory
    .filter(row => lastWritten.has(row.sessionId) && !inFile.has(row.sessionId))
    .map(row => row.sessionId);
  return { removals, synced, upserts };
};

/**
 * Fetches the launch target's complete snapshot once and applies what other instances changed to Session History, behind
 * queued writes. Never calls the Agent. Resolves whether the snapshot was applied (`false` when the hub could not be
 * read, so the caller can retry on the next notification or reconnect).
 */
export const syncExternalTrackedSessions = Effect.fn('syncExternalTrackedSessions')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  options: SyncExternalOptions,
) {
  const { dropRow } = options;
  let settled = false;
  yield* enqueueEffect(launchTarget, cache =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(fetchSnapshot(launchTarget));
      if (Exit.isFailure(exit)) {
        yield* Effect.logWarning('tracked sessions external sync failed', Redacted.make(exit.cause)).pipe(
          annotateLaunchTargetLogs(launchTarget),
        );
        return;
      }
      const hubRows = exit.value;
      let targets = activityByRegistry.get(registry);
      if (targets === undefined) {
        targets = new Map();
        activityByRegistry.set(registry, targets);
      }
      let activity = targets.get(launchTarget);
      if (activity === undefined) {
        activity = new Map();
        targets.set(launchTarget, activity);
      }
      const selected = registry.get(selectedAtom);
      const getSnapshot = (target: AgentLaunchTarget) => registry.get(backendHarnessSnapshotAtom(target));
      let viewedSessionId: string | undefined;
      for (const row of hubRows) {
        const key = row.sessionId;
        const previous = activity.get(key);
        if (
          row.lastActivityAt !== null &&
          (previous === undefined || previous === null || row.lastActivityAt > previous) &&
          selected?._tag === 'Session' &&
          selected.sessionId === row.sessionId &&
          findLaunchTargetForSessionId(getSnapshot, row.sessionId, registry.get(showArchivedAtom)) === launchTarget
        ) {
          viewedSessionId = row.sessionId;
        } else {
          activity.set(key, row.lastActivityAt);
        }
      }
      const currentKeys = new Set(hubRows.map(row => row.sessionId));
      for (const key of activity.keys()) {
        if (!currentKeys.has(key)) {
          activity.delete(key);
        }
      }
      if (viewedSessionId !== undefined) {
        const viewed = yield* Effect.exit(hubStore.markViewed({ launchTarget, sessionId: viewedSessionId }));
        if (Exit.isSuccess(viewed)) {
          const row = hubRows.find(item => item.sessionId === viewedSessionId);
          if (row !== undefined) activity.set(viewedSessionId, row.lastActivityAt);
        }
      }
      const allRows = hubRows.map(historyEntryOf);
      const memory = registry.get(backendHarnessSnapshotAtom(launchTarget)).sessionHistory;
      const { removals, synced, upserts } = reconcileExternalTracked(allRows, memory, cache.lastWritten, row =>
        trackedRowInScope(registry, launchTarget, row),
      );
      // Mark as known first, so the persister (subscribed to the snapshot) sees nothing to write back.
      const known = new Set([...synced, ...upserts].map(row => row.sessionId));
      noteHubRows(registry, launchTarget, cache, hubRows, { trackFingerprints: id => known.has(id) });
      const inHub = new Set(hubRows.map(row => row.sessionId));
      for (const id of removals) {
        cache.lastWritten.delete(id);
        cache.revisions.delete(id);
        cache.bases.delete(id);
      }
      for (const id of [...cache.revisions.keys()]) {
        if (!inHub.has(id)) {
          cache.revisions.delete(id);
          cache.bases.delete(id);
        }
      }
      if (upserts.length > 0) {
        updateHarnessSnapshot(registry, launchTarget, current => {
          const incoming = new Map(upserts.map(row => [row.sessionId, row]));
          const present = new Set(current.sessionHistory.map(row => row.sessionId));
          return replaceSessionHistory(current, [
            ...current.sessionHistory.map(row => {
              const next = incoming.get(row.sessionId);
              return next === undefined ? row : { ...next, unavailable: row.unavailable };
            }),
            ...upserts.filter(row => !present.has(row.sessionId)),
          ]);
        });
      }
      yield* Effect.forEach(removals, id => dropRow(launchTarget, id), { discard: true });
      settled = true;
    }),
  );
  return settled;
});

/**
 * Removes one Tracked session's row (Delete), behind any write already queued. Uses the revision last read; when the row
 * changed elsewhere meanwhile, the user's delete still wins. Failures are logged, not thrown.
 */
export const untrackSession = Effect.fn('untrackSession')(function* (
  launchTarget: AgentLaunchTarget,
  sessionId: string,
) {
  yield* enqueueEffect(launchTarget, cache =>
    Effect.gen(function* () {
      const revision = cache.revisions.get(sessionId);
      const forget = () => {
        cache.lastWritten.delete(sessionId);
        cache.revisions.delete(sessionId);
        cache.bases.delete(sessionId);
        cache.pending.delete(sessionId);
      };
      if (revision === undefined) {
        forget();
        return;
      }
      const attempt = (rev: string): Effect.Effect<void, StoreError> =>
        hubStore.deleteTrackedSession({ launchTarget, revision: rev, sessionId }).pipe(
          Effect.asVoid,
          Effect.catchTag('RevisionConflict', ({ current }) =>
            current === null ? Effect.void : attempt(current.revision),
          ),
        );
      const exit = yield* Effect.exit(attempt(revision));
      if (Exit.isFailure(exit)) {
        yield* Effect.logWarning('tracked session untrack failed', Redacted.make(exit.cause)).pipe(
          annotateLaunchTargetLogs(launchTarget),
        );
        return;
      }
      forget();
    }),
  );
});

/** Move persisted and live workspace stamps together inside each target's write queue (a Workspace project re-picked to another file). */
export const restampTrackedSessions = Effect.fn('restampTrackedSessions')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  from: string,
  to: string,
) {
  let result: Exit.Exit<void, unknown> = Exit.void;
  yield* enqueueEffect(launchTarget, cache =>
    Effect.gen(function* () {
      result = yield* Effect.exit(
        Effect.gen(function* () {
          const rows = yield* fetchSnapshot(launchTarget);
          const moved = rows.filter(row => row.payload.workspaceFile === from);
          const saved: StoreTrackedSession[] = [];
          for (const row of moved) {
            const restamp = (
              revision: string,
              payload: TrackedPayload,
            ): Effect.Effect<StoreTrackedSession, StoreError> =>
              hubStore
                .updateTrackedSession({ launchTarget, payload, revision, sessionId: row.sessionId })
                .pipe(
                  Effect.catchTag('RevisionConflict', ({ current }) =>
                    current === null
                      ? Effect.succeed(row)
                      : restamp(current.revision, { ...current.payload, workspaceFile: to }),
                  ),
                );
            saved.push(yield* restamp(row.revision, { ...row.payload, workspaceFile: to }));
          }
          const stored = saved.map(historyEntryOf);
          updateHarnessSnapshot(registry, launchTarget, current => {
            const present = new Set(current.sessionHistory.map(row => row.sessionId));
            const eligible = stored.filter(row => trackedRowInScope(registry, launchTarget, row));
            for (const [index, row] of stored.entries()) {
              if (present.has(row.sessionId) || trackedRowInScope(registry, launchTarget, row)) {
                const hubRow = saved[index];
                if (hubRow !== undefined) noteSaved(cache, hubRow);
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
      );
    }),
  );
  return yield* result;
});

/** Applies the pins from a hub ack for one row (the writer's own pin / unpin), before the notification's refetch arrives. */
const applyPinAck = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  row: StoreTrackedSession | null,
): void => {
  const without = registry.get(pinnedSessionsAtom(launchTarget)).filter(pin => pin.sessionId !== sessionId);
  registry.set(
    pinnedSessionsAtom(launchTarget),
    row?.pinnedAt === null || row === null ? without : [...without, { cwd: row.cwd, sessionId }],
  );
};

/** Pins a session in the hub and in state, behind the launch target's queue. No-op until pins are loaded. */
export const pinTracked = Effect.fn('pinTracked')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  sessionId: string,
) {
  if (!registry.get(pinsLoadedAtom(launchTarget))) {
    return;
  }
  yield* enqueueEffect(launchTarget, () =>
    Effect.gen(function* () {
      const row = yield* hubStore.pinSession({ launchTarget, sessionId });
      applyPinAck(registry, launchTarget, sessionId, row);
    }),
  );
});

/** Drops pins in the hub and in state, behind the launch target's queue. No-op until pins are loaded; failures only warn. */
export const unpinTracked = Effect.fn('unpinTracked')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  sessionIds: readonly string[],
) {
  if (sessionIds.length === 0 || !registry.get(pinsLoadedAtom(launchTarget))) {
    return;
  }
  yield* enqueueEffect(launchTarget, () =>
    Effect.gen(function* () {
      yield* hubStore.unpinSessions({ launchTarget, sessionIds });
      const dropped = new Set(sessionIds);
      registry.set(
        pinnedSessionsAtom(launchTarget),
        registry.get(pinnedSessionsAtom(launchTarget)).filter(pin => !dropped.has(pin.sessionId)),
      );
    }).pipe(Effect.catchCause(cause => Effect.logWarning('unpin sessions failed', Redacted.make(cause)))),
  );
});
