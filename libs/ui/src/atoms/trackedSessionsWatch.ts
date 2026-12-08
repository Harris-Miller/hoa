import type { HostServices } from '@lib/context-services';
import { Effect, Exit, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import type { HistoryEntry } from '../host/acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { dropSession, replaceSessionHistory } from '../host/harnessStateTransitions.ts';
import { hubStore } from '../host/hubStore.ts';
/**
 * Applies what other app instances (desktop, VS Code) changed in the hub's Tracked sessions to Session History (add,
 * update, archive flag, remove) without touching Agent state. A notification or a (re)connect refetches the complete
 * launch-target snapshot and reconciles with it; a partial list would make unrelated rows look deleted. It runs on the
 * target's write queue, so it never overtakes a local write's acknowledgement. See `trackedSessions.ts` for `lastWritten`.
 */
import { annotateLaunchTargetLogs } from '../host/sessionTelemetry.ts';
import {
  backendHarnessSnapshotAtom,
  findLaunchTargetForSessionId,
  selectedAtom,
  showArchivedAtom,
} from './backendState.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { updateAndClearSelection } from './sessionLifecycle.ts';
import { enqueue, fingerprint, historyEntryOf, noteHubRows, trackedRowInScope } from './trackedSessions.ts';

const activityByRegistry = new WeakMap<AtomRegistry.AtomRegistry, Map<AgentLaunchTarget, Map<string, number | null>>>();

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
 * the hub was Deleted elsewhere; unknown memory rows are pending local creates and stay.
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
  for (const row of fileRows.filter(isEligible)) {
    const json = fingerprint(row);
    const known = lastWritten.get(row.sessionId);
    const existing = inMemory.get(row.sessionId);
    if (known === json) {
      // Equal to what we know is in the file: no external change.
    } else if (existing === undefined) {
      if (known === undefined) upserts.push(row);
    } else if (fingerprint(existing) !== json) {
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
export const applyExternalTrackedSessions = Effect.fn('applyExternalTrackedSessions')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  isStopped: () => boolean = () => false,
) {
  const context = yield* Effect.context<HostServices>();
  const run = Effect.runPromiseWith(context);
  const runExit = Effect.runPromiseExitWith(context);
  let settled = false;
  yield* Effect.promise(() =>
    enqueue(launchTarget, async cache => {
      const exit = await runExit(hubStore.listTrackedSessions({ launchTarget }));
      if (Exit.isFailure(exit)) {
        await run(
          Effect.logWarning('tracked sessions external sync failed', Redacted.make(exit.cause)).pipe(
            annotateLaunchTargetLogs(launchTarget),
          ),
        );
        return;
      }
      // The sync was stopped while this work was queued or reading: apply nothing.
      if (isStopped()) return;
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
        const viewed = await runExit(hubStore.markViewed({ launchTarget, sessionId: viewedSessionId }));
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
      await run(
        Effect.forEach(
          removals,
          id => updateAndClearSelection(registry, launchTarget, id, current => dropSession(current, id)),
          { discard: true },
        ),
      );
      settled = true;
    }),
  );
  return settled;
});
