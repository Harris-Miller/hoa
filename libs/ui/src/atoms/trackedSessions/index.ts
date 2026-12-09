/**
 * Tracked sessions: the Hub store's Tracked session rows per launch target, behind one interface. The module hydrates the
 * eligible rows into the Backend harness snapshot, writes every changed Session History row, applies what other app
 * instances changed in the hub, and removes a row only on an explicit {@link untrackSession}.
 *
 * Invariants:
 * - Writes for a launch target are serialised on one queue, together with write acknowledgements, notification-triggered
 *   reads and pin changes, so a read never overtakes the acknowledgement it follows.
 * - {@link afterTrackedWrites} resolves once the queued writes have been attempted, so rows the store knows are in the hub
 *   unless a write failed or ended conflict-pending; a hub operation on a row must still tolerate it missing.
 * - The module never deletes a row except through {@link untrackSession}.
 *
 * Revisions, fingerprints, the queue, `lastWritten`, rebase and the hub row operations are implementation, not exported.
 * Only `index.ts` may be imported by non-test code outside this directory (tests may deep-import pure internals such as
 * `trackedRecordOf` and `reconcileExternalTracked`).
 */
export {
  afterTrackedWrites,
  dismissTrackedConflict,
  retryTrackedConflict,
  startTrackedSessions,
  trackedConflictsAtom,
} from './persist.ts';
export type { RetryOutcome, TrackedConflict } from './persist.ts';
export { registerPendingCreate, settleTrackedSessionWrites } from './store.ts';
export type { PendingCreate, PendingMembership } from './store.ts';
export {
  hydrateTrackedSessions,
  pinTracked,
  restampTrackedSessions,
  syncExternalTrackedSessions,
  unpinTracked,
  untrackSession,
} from './sync.ts';
export type { SyncExternalOptions } from './sync.ts';
