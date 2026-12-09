import type { HostServices } from '@lib/context-services';
/**
 * Tracked sessions store, owned in one place: the Hub store's Tracked session rows per launch target. Hydrates the
 * eligible rows into the Backend harness snapshot, writes every changed Session History row (creating it, or updating it
 * with the revision last read), and removes a row only on an explicit {@link untrackSession}. The persister never deletes.
 * Every write for a launch target runs through that target's one queue, together with the application of write
 * acknowledgements, notification-triggered reads and reconnect snapshots, so an update computed before an untrack can
 * never resurrect the removed row and a read never overtakes the acknowledgement it follows.
 *
 * Other app instances share the hub: `trackedSessionsWatch.ts` refetches the complete launch-target snapshot on every
 * notification and reconciles Session History with it. `lastWritten` is "what we know is in the hub" (the fingerprint of a
 * row's stored encoding): it tells an external Delete (known, now absent) from a pending local create (unknown) and keeps
 * our own writes from echoing. `revisions` and `bases` are the last revision and payload read or written per row: an update
 * sends the revision, and a conflict rebases the local edit onto the hub's row field by field against that base.
 */
import type { StoreError, StoreTrackedSession, TrackedSessionPayload } from '@lib/hub/protocol';
import { Effect, Exit, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';
import { Atom } from 'effect/reactivity';

import type { HistoryEntry } from '../host/acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { replaceSessionHistory } from '../host/harnessStateTransitions.ts';
import { decodeHistoryEntry, encodeHistoryEntry } from '../host/historyEntry.ts';
import { hubStore } from '../host/hubStore.ts';
import { inferProject } from '../host/projectResolution.ts';
import { rowInSessionListScope } from '../host/sessionListScope.ts';
import { annotateLaunchTargetLogs } from '../host/sessionTelemetry.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { pinnedSessionsAtom, pinsLoadedAtom } from './pinsState.atoms.ts';
import { activeProjectsAtom, projectsAtom, windowProjectIdAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { ensureWorkspaceProject } from './trackSession.ts';
import { workspaceFilesAtom } from './workspaceFiles.atoms.ts';
import { ownedSessionKeysAtom } from './workstreamsState.atoms.ts';

type Payload = TrackedSessionPayload;

/** A Session History row as stored: encoded (`historyEntry.ts`), without the live-only `unavailable` marker. */
export const trackedRecordOf = ({ unavailable: _unavailable, ...row }: HistoryEntry): Payload =>
  encodeHistoryEntry(row) as Payload;

/** What the persister compares against `lastWritten` for a row: the JSON of its stored encoding (`undefined` fields drop out, as they do on the wire). */
export const fingerprint = (row: HistoryEntry): string => JSON.stringify(trackedRecordOf(row));

/** How a session came to exist, and what it joins: what the hub's create needs beyond the record. Registered by the creation point. */
export type PendingCreate = {
  readonly origin: 'created' | 'fork' | 'handoff' | 'imported' | 'unknown';
  readonly workstreamId?: string;
} & PendingMembership;

/** Exclusive: inherit a source's Project and Workstream, name the Project (when known), match one exactly, or have none. */
export type PendingMembership =
  | {
      /** A Handoff target or fork inherits its source's Project and Workstream. */
      readonly inheritFrom: { readonly launchTarget: string; readonly sessionId: string };
      readonly projectId?: never;
      readonly projectless?: never;
      readonly projectMatch?: never;
    }
  | {
      readonly inheritFrom?: never;
      /** The Project the session was created in, when it is known (a Handoff's destination Project). */
      readonly projectId?: string;
      readonly projectless?: never;
      readonly projectMatch?: never;
    }
  | {
      readonly inheritFrom?: never;
      readonly projectId?: never;
      readonly projectless?: never;
      /** Input to `trackSession`: the Project is the one with exactly this cwd and Additional directories, else none. */
      readonly projectMatch: 'exact';
    }
  | {
      readonly inheritFrom?: never;
      readonly projectId?: never;
      /** Stored: the session has no Project and is never given one by its cwd. */
      readonly projectless: true;
      readonly projectMatch?: never;
    };

/**
 * A local edit the hub's row beat, or one that could not be saved after repeated conflicts. The hub's value is kept; only
 * the fields that were not saved wait here (`pendingFields`: their local values, `undefined` meaning "remove") to be retried
 * with {@link retryTrackedConflict} on top of whatever the hub holds by then, so a retry never rewrites other fields.
 */
export type TrackedConflict = {
  readonly keys: readonly string[];
  readonly launchTarget: AgentLaunchTarget;
  readonly pendingFields: Readonly<Record<string, unknown>>;
  readonly sessionId: string;
};

/** Unresolved edit conflicts (retryable with {@link retryTrackedConflict}). */
export const trackedConflictsAtom = Atom.make<readonly TrackedConflict[]>([]).pipe(
  Atom.withLabel('trackedConflicts'),
  Atom.keepAlive,
);

/** What the store knows per launch target: its write queue, `lastWritten` (sessionId -> fingerprint), and the hub's revision and payload per row. */
export type TargetTracked = {
  writes: Promise<void>;
  lastWritten: Map<string, string>;
  revisions: Map<string, string>;
  bases: Map<string, Payload>;
  pending: Map<string, PendingCreate>;
};

const caches = new Map<AgentLaunchTarget, TargetTracked>();

export const cacheOf = (launchTarget: AgentLaunchTarget): TargetTracked => {
  let cache = caches.get(launchTarget);
  if (cache === undefined) {
    cache = {
      bases: new Map(),
      lastWritten: new Map(),
      pending: new Map(),
      revisions: new Map(),
      writes: Promise.resolve(),
    };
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
        Effect.logWarning('tracked sessions write failed', Redacted.make(cause)).pipe(
          annotateLaunchTargetLogs(launchTarget),
        ),
      );
    });
  cache.writes = next;
  return next;
};

/**
 * Effect form of {@link enqueue}: `work` runs on the launch target's queue with this fiber's context. A failure of `work`
 * is logged (redacted) by the queue and the queue carries on, so the returned Effect never fails.
 */
export const enqueueEffect = <R>(
  launchTarget: AgentLaunchTarget,
  work: (cache: TargetTracked) => Effect.Effect<void, unknown, R>,
): Effect.Effect<void, never, R> =>
  Effect.gen(function* () {
    const run = Effect.runPromiseWith(yield* Effect.context<R>());
    yield* Effect.promise(() => enqueue(launchTarget, cache => run(work(cache))));
  });

/** Test/shutdown helper: resolves once every launch target's write queue has drained (including writes queued meanwhile). */
export const settleTrackedSessionWrites = async (): Promise<void> => {
  const pending = [...caches.values()].map(cache => cache.writes);
  await Promise.all(pending);
  if ([...caches.values()].some((cache, i) => cache.writes !== pending[i])) await settleTrackedSessionWrites();
};

/** Forgets what is known of a launch target's hub rows: a fresh startup hydration compares against the hub again. */
export const resetTrackedSessionWrites = (launchTarget: AgentLaunchTarget): void => {
  const cache = cacheOf(launchTarget);
  cache.lastWritten.clear();
  cache.revisions.clear();
  cache.bases.clear();
  cache.pending.clear();
};

/** Registers how a session about to be tracked came to exist; the persister's create consumes it. */
export const registerPendingCreate = (
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  create: PendingCreate,
): void => {
  cacheOf(launchTarget).pending.set(sessionId, create);
};

/** A hub row as a Session History row: its stored record decoded, plus the Project the hub says it belongs to. */
export const historyEntryOf = (row: StoreTrackedSession): HistoryEntry => ({
  ...decodeHistoryEntry(row.payload),
  ...(row.projectId === null ? {} : { projectId: row.projectId }),
});

/** Whether a hub row is listed on this host: its Project is listed (desktop: unarchived and ready; VS Code: the window's), or a Workstream owns it. */
export const trackedRowInScope = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  row: { readonly projectId?: string; readonly sessionId: string },
): boolean =>
  rowInSessionListScope(
    registry.get(sessionListScopeAtom),
    registry.get(activeProjectsAtom),
    registry.get(workspaceFilesAtom),
    row,
    registry.get(windowProjectIdAtom),
  ) || registry.get(ownedSessionKeysAtom).has(`${launchTarget}:${row.sessionId}`);

/** The launch target's rows from the hub: every one, so a partial list never makes unrelated rows look deleted. */
const fetchSnapshot = (launchTarget: AgentLaunchTarget) => hubStore.listTrackedSessions({ launchTarget });

/** The pins among a complete launch-target snapshot, in pin order. */
const setPins = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  rows: readonly StoreTrackedSession[],
): void => {
  const pinned = rows
    .filter(row => row.pinnedAt !== null)
    .toSorted((a, b) => (a.pinOrdinal ?? 0) - (b.pinOrdinal ?? 0))
    .map(row => ({ cwd: row.cwd, sessionId: row.sessionId }));
  registry.set(pinnedSessionsAtom(launchTarget), pinned);
  registry.set(pinsLoadedAtom(launchTarget), true);
};

/** Remember what the hub has for these rows (revision, payload, fingerprint) and mirror the pins into state. */
const noteHubRows = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  cache: TargetTracked,
  rows: readonly StoreTrackedSession[],
  options: { readonly trackFingerprints: (sessionId: string) => boolean },
): void => {
  for (const row of rows) {
    cache.revisions.set(row.sessionId, row.revision);
    cache.bases.set(row.sessionId, row.payload);
    if (options.trackFingerprints(row.sessionId)) {
      cache.lastWritten.set(row.sessionId, fingerprint(historyEntryOf(row)));
    }
  }
  setPins(registry, launchTarget, rows);
};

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
        setPins(registry, launchTarget, rows);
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

type Written = { readonly kind: 'conflict-pending' } | { readonly kind: 'gone' } | { readonly kind: 'saved' };

/** Remember a saved row as what the hub has now. */
const noteSaved = (cache: TargetTracked, saved: StoreTrackedSession): void => {
  cache.revisions.set(saved.sessionId, saved.revision);
  cache.bases.set(saved.sessionId, saved.payload);
  cache.lastWritten.set(saved.sessionId, fingerprint(historyEntryOf(saved)));
  cache.pending.delete(saved.sessionId);
};

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const pick = (from: Readonly<Record<string, unknown>>, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(keys.map(key => [key, from[key]]));

/** The payload with the pending fields applied over it (`undefined` removes the field). */
const applyFields = (payload: Payload, fields: Readonly<Record<string, unknown>>): Payload => {
  const changed = new Set(Object.keys(fields));
  const kept = Object.entries(payload).filter(([key]) => !changed.has(key));
  const set = Object.entries(fields).filter(([, value]) => value !== undefined);
  return Object.fromEntries([...kept, ...set]) as Payload;
};

const sameSession = (c: TrackedConflict, launchTarget: AgentLaunchTarget, sessionId: string): boolean =>
  c.launchTarget === launchTarget && c.sessionId === sessionId;

/** Records fields of a session's edit that wait for a retry, merged with what already waits for the same session. */
const addConflict = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  fields: Readonly<Record<string, unknown>>,
): void => {
  const all = registry.get(trackedConflictsAtom);
  const pendingFields = { ...all.find(c => sameSession(c, launchTarget, sessionId))?.pendingFields, ...fields };
  registry.set(trackedConflictsAtom, [
    ...all.filter(c => !sameSession(c, launchTarget, sessionId)),
    { keys: Object.keys(pendingFields), launchTarget, pendingFields, sessionId },
  ]);
};

/** Drops pending fields (all of them when `keys` is omitted) of a session's conflict; the conflict goes when none are left. */
const clearConflict = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  sessionId: string,
  keys?: readonly string[],
): void => {
  const all = registry.get(trackedConflictsAtom);
  const existing = all.find(c => sameSession(c, launchTarget, sessionId));
  if (existing === undefined) return;
  const pendingFields =
    keys === undefined
      ? {}
      : Object.fromEntries(Object.entries(existing.pendingFields).filter(([key]) => !keys.includes(key)));
  const rest = all.filter(c => c !== existing);
  registry.set(
    trackedConflictsAtom,
    Object.keys(pendingFields).length === 0
      ? rest
      : [...rest, { ...existing, keys: Object.keys(pendingFields), pendingFields }],
  );
};

/**
 * Rebase a local edit onto the hub's row: per top-level field, the side that changed it since `base` wins; a field both sides
 * changed to different values keeps the hub's value and is reported, so neither edit is silently discarded.
 */
export const rebasePayload = (
  base: Payload,
  local: Payload,
  remote: Payload,
): { readonly conflicts: readonly string[]; readonly merged: Payload } => {
  const merged: Record<string, unknown> = {};
  const conflicts: string[] = [];
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    const localChanged = !sameJson(local[key], base[key]);
    const remoteChanged = !sameJson(remote[key], base[key]);
    const winner = localChanged && !(remoteChanged && !sameJson(local[key], remote[key])) ? local : remote;
    if (localChanged && remoteChanged && !sameJson(local[key], remote[key])) conflicts.push(key);
    if (key in winner) merged[key] = winner[key];
  }
  return { conflicts, merged: merged as Payload };
};

const MAX_REBASES = 5;

/** Memory's row takes the payload the hub holds (keeping the live-only `unavailable` marker and the Project). */
const applyHubPayload = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  hubRow: StoreTrackedSession,
): void => {
  const next = decodeHistoryEntry(hubRow.payload);
  updateHarnessSnapshot(registry, launchTarget, snapshot =>
    replaceSessionHistory(
      snapshot,
      snapshot.sessionHistory.map(entry =>
        entry.sessionId === hubRow.sessionId
          ? {
              ...next,
              ...(entry.projectId === undefined ? {} : { projectId: entry.projectId }),
              ...(entry.unavailable === undefined ? {} : { unavailable: entry.unavailable }),
            }
          : entry,
      ),
    ),
  );
};

/** The Project an unattributed row belongs to: the window's (VS Code, get-or-create), else the one its cwd and directories name; none for an inheriting row. */
const resolveProjectOfRow = (
  registry: AtomRegistry.AtomRegistry,
  row: HistoryEntry,
  inherits: boolean,
): Effect.Effect<string | undefined> =>
  inherits
    ? Effect.succeed(undefined)
    : ensureWorkspaceProject(registry, row.cwd).pipe(
        Effect.map(
          window =>
            window ??
            inferProject(registry.get(projectsAtom), row, {
              windowOnly: registry.get(sessionListScopeAtom)._tag === 'Cwd',
            })?.id,
        ),
      );

/** Writes one changed row: creates it, or updates it with the revision last read, rebasing on a conflict. */
const writeRow = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  cache: TargetTracked,
  row: HistoryEntry,
): Effect.Effect<Written, StoreError> =>
  Effect.gen(function* () {
    const { sessionId } = row;
    const record = trackedRecordOf(row);
    const revision = cache.revisions.get(sessionId);
    if (revision === undefined) {
      const pending = cache.pending.get(sessionId);
      // A row with no Project yet (VS Code's first session in a window, or a path that never named one) gets its Project here.
      const inheritFrom = pending?.inheritFrom;
      const projectId =
        pending?.projectId ??
        row.projectId ??
        (pending?.projectless === true
          ? undefined
          : yield* resolveProjectOfRow(registry, row, inheritFrom !== undefined));
      const created = yield* hubStore.createTrackedSession({
        launchTarget,
        membership:
          inheritFrom !== undefined
            ? { _tag: 'inherit', ...inheritFrom }
            : projectId !== undefined
              ? { _tag: 'project', projectId }
              : { _tag: 'projectless' },
        origin: pending?.origin ?? 'unknown',
        record,
        ...(pending?.workstreamId === undefined ? {} : { workstreamId: pending.workstreamId }),
      });
      noteSaved(cache, created.session);
      // Someone else created it first: what we hold may still differ from what is there.
      return created.created || sameJson(created.session.payload, record)
        ? { kind: 'saved' }
        : yield* writeRow(registry, launchTarget, cache, row);
    }
    let attempt = 0;
    let sendRevision = revision;
    let payload: Payload = record;
    const baseAtStart = cache.bases.get(sessionId);
    // The fields this edit changed: a pending edit of the same field from an earlier conflict is superseded once they are saved.
    const edited =
      baseAtStart === undefined
        ? []
        : [...new Set([...Object.keys(record), ...Object.keys(baseAtStart)])].filter(
            key => !sameJson(record[key], baseAtStart[key]),
          );
    const conflicted = new Set<string>();
    while (true) {
      const result = yield* Effect.exit(
        hubStore.updateTrackedSession({ launchTarget, payload, revision: sendRevision, sessionId }),
      );
      if (Exit.isSuccess(result)) {
        noteSaved(cache, result.value);
        clearConflict(
          registry,
          launchTarget,
          sessionId,
          edited.filter(key => !conflicted.has(key)),
        );
        // A rebased write saved more than this window's edit: memory takes what the hub now has.
        if (attempt > 0) applyHubPayload(registry, launchTarget, result.value);
        return { kind: 'saved' };
      }
      const failure = result.cause.reasons.find(reason => reason._tag === 'Fail');
      const error = failure?._tag === 'Fail' ? failure.error : undefined;
      if (error?._tag !== 'RevisionConflict') {
        return yield* Effect.failCause(result.cause);
      }
      const { current } = error;
      if (current === null) {
        // Deleted elsewhere: the reconcile that follows its notification removes the row; nothing to write.
        return { kind: 'gone' };
      }
      // Always against the row this edit was made on: the later rereads are other windows' changes, not part of the edit.
      const { conflicts, merged } = rebasePayload(baseAtStart ?? current.payload, record, current.payload);
      for (const key of conflicts) conflicted.add(key);
      if (conflicts.length > 0) {
        addConflict(registry, launchTarget, sessionId, pick(record, conflicts));
        yield* Effect.logWarning('tracked session edit conflicts with a change from another window').pipe(
          annotateLaunchTargetLogs(launchTarget),
          Effect.annotateLogs({ fieldCount: conflicts.length }),
        );
      }
      // Take the hub's row as known, then write whatever of the local edit still differs from it.
      cache.revisions.set(sessionId, current.revision);
      cache.bases.set(sessionId, current.payload);
      const unsaved = [...new Set([...Object.keys(merged), ...Object.keys(current.payload)])].filter(
        key => !sameJson(merged[key], current.payload[key]),
      );
      if (unsaved.length === 0 || attempt >= MAX_REBASES) {
        // Too many rebases in a row: the edit is not dropped, it waits for a retry like a conflicting one.
        if (unsaved.length > 0) {
          addConflict(registry, launchTarget, sessionId, pick(merged, unsaved));
          yield* Effect.logWarning('tracked session edit kept pending after repeated conflicts').pipe(
            annotateLaunchTargetLogs(launchTarget),
            Effect.annotateLogs({ fieldCount: unsaved.length }),
          );
        }
        noteSaved(cache, current);
        applyHubPayload(registry, launchTarget, current);
        return conflicts.length > 0 || unsaved.length > 0 ? { kind: 'conflict-pending' } : { kind: 'saved' };
      }
      payload = merged;
      sendRevision = current.revision;
      attempt += 1;
    }
  });

/**
 * Writes a launch target's Session History rows whenever its snapshot changes. Writes are queued and skipped for rows
 * unchanged since they were last written; nothing is ever deleted. Returns the unsubscribe.
 */
/** Writes the launch target's changed Session History rows (the persister's one job); idempotent, so it can also be run on demand. */
const persistChanged = async (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  cache: TargetTracked,
): Promise<void> => {
  const changed = registry
    .get(backendHarnessSnapshotAtom(launchTarget))
    .sessionHistory.filter(row => cache.lastWritten.get(row.sessionId) !== fingerprint(row));
  await Effect.runPromise(
    Effect.forEach(
      changed,
      row =>
        writeRow(registry, launchTarget, cache, row).pipe(
          Effect.catchCause(cause =>
            Effect.logWarning('tracked sessions persist failed', cause).pipe(annotateLaunchTargetLogs(launchTarget)),
          ),
        ),
      { concurrency: 1, discard: true },
    ),
  );
};

/**
 * Writes a launch target's Session History rows whenever its snapshot changes. Writes are queued and skipped for rows
 * unchanged since they were last written; nothing is ever deleted. Returns the unsubscribe.
 */
export const startTrackedSessionsPersistence = Effect.fn('startTrackedSessionsPersistence')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
) {
  // A fresh persistence starts from what the hub has, not from what an earlier one knew.
  resetTrackedSessionWrites(launchTarget);
  yield* Effect.void;
  return registry.subscribe(backendHarnessSnapshotAtom(launchTarget), () => {
    enqueue(launchTarget, cache => persistChanged(registry, launchTarget, cache));
  });
});

/**
 * Writes whatever of the launch target's rows is not in the hub yet, and resolves when that is done. For a caller that needs
 * a row it just added to be known to the hub (adopting a session into a Workstream) without waiting for the next notification.
 */
export const flushTrackedWrites = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
): Promise<void> => enqueue(launchTarget, cache => persistChanged(registry, launchTarget, cache));

/** What a retry did: saved the pending fields (or the hub already had them), found the row deleted, or kept them pending. */
export type RetryOutcome = 'gone' | 'kept' | 'saved';

/** Gives up a conflicting local edit: the hub's value stays. */
export const dismissTrackedConflict = (registry: AtomRegistry.AtomRegistry, conflict: TrackedConflict): void => {
  clearConflict(registry, conflict.launchTarget, conflict.sessionId);
};

/**
 * Retries a conflict's pending fields on top of the hub's current row, on the launch target's queue: only those fields are
 * written (never the rest of an old copy of the row), with the revision just read. The conflict is cleared only once the hub
 * has them (or the row is gone); a failed attempt, a conflict again after several rereads, or an unreachable hub leaves it
 * pending to retry later.
 */
export const retryTrackedConflict = (
  registry: AtomRegistry.AtomRegistry,
  conflict: TrackedConflict,
): Effect.Effect<RetryOutcome, never, HostServices> =>
  Effect.gen(function* () {
    const { launchTarget, sessionId } = conflict;
    let outcome: RetryOutcome = 'kept';
    yield* enqueueEffect(launchTarget, cache =>
      Effect.gen(function* () {
        // The queue may have changed the conflict (more fields, or some saved) since the click.
        const latest = registry.get(trackedConflictsAtom).find(c => sameSession(c, launchTarget, sessionId));
        if (latest === undefined) {
          outcome = 'saved';
          return;
        }
        const attempt = (n: number): Effect.Effect<RetryOutcome, StoreError> =>
          Effect.gen(function* () {
            const row = (yield* fetchSnapshot(launchTarget)).find(item => item.sessionId === sessionId);
            if (row === undefined) return 'gone';
            const payload = applyFields(row.payload, latest.pendingFields);
            if (sameJson(payload, row.payload)) {
              noteSaved(cache, row);
              applyHubPayload(registry, launchTarget, row);
              return 'saved';
            }
            const saved = yield* hubStore
              .updateTrackedSession({ launchTarget, payload, revision: row.revision, sessionId })
              .pipe(
                Effect.map((value): StoreTrackedSession | undefined => value),
                Effect.catchTag('RevisionConflict', () => Effect.succeed(undefined)),
              );
            if (saved === undefined) return n < MAX_REBASES ? yield* attempt(n + 1) : 'kept';
            noteSaved(cache, saved);
            applyHubPayload(registry, launchTarget, saved);
            return 'saved';
          });
        const exit = yield* Effect.exit(attempt(0));
        if (Exit.isFailure(exit)) {
          yield* Effect.logWarning('tracked session conflict retry failed', Redacted.make(exit.cause)).pipe(
            annotateLaunchTargetLogs(launchTarget),
          );
          return;
        }
        outcome = exit.value;
        if (outcome !== 'kept') clearConflict(registry, launchTarget, sessionId, latest.keys);
      }),
    );
    return outcome;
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
            const restamp = (revision: string, payload: Payload): Effect.Effect<StoreTrackedSession, StoreError> =>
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
export const applyPinAck = (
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

export { noteHubRows };
