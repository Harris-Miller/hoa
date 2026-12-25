/**
 * Writing: the persister that writes every changed Session History row to the hub (create, or update with the revision
 * last read, rebasing on a conflict), and the edit conflicts that wait for a retry. `lastWritten` is defined in `store.ts`.
 * Implementation: import `./index.ts` from outside this directory.
 */
import type { HostServices } from '@lib/context-services';
import type { HistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { replaceSessionHistory } from '@lib/orchestration/harness/harnessStateTransitions';
import { decodeHistoryEntry } from '@lib/orchestration/harness/historyEntry';
import { annotateLaunchTargetLogs } from '@lib/orchestration/harness/sessionTelemetry';
import type { StoreError, StoreTrackedSession } from '@lib/orchestration/protocol';
import { Effect, Exit, Option, Redacted } from 'effect';
import { ChildProcessSpawner } from 'effect/process';
import type { AtomRegistry } from 'effect/reactivity';
import { Atom } from 'effect/reactivity';

import { inferProjectInRepo } from '../../host/gitRepoRoot.ts';
import { hubStore } from '../../host/hubStore.ts';
import { inferProject } from '../../host/projectResolution.ts';
import { backendHarnessSnapshotAtom } from '../backendState.atoms.ts';
import { projectsAtom } from '../projectsState.atoms.ts';
import { sessionListScopeAtom } from '../sessionListScope.atoms.ts';
import { ensureWorkspaceProject } from '../workspaceProject.ts';
import {
  enqueue,
  enqueueEffect,
  fetchSnapshot,
  fingerprint,
  noteSaved,
  resetTrackedSessionWrites,
  trackedRecordOf,
} from './store.ts';
import type { TargetTracked, TrackedPayload } from './store.ts';

/** What runs git for each launch target's persister (captured when it starts); a persister not started has none, and maps nothing. */
const gitSpawners = new Map<AgentLaunchTarget, ChildProcessSpawner.ChildProcessSpawner['Service']>();

type Written = { readonly kind: 'conflict-pending' } | { readonly kind: 'gone' } | { readonly kind: 'saved' };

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

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const pick = (from: Readonly<Record<string, unknown>>, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(keys.map(key => [key, from[key]]));

/** The payload with the pending fields applied over it (`undefined` removes the field). */
const applyFields = (payload: TrackedPayload, fields: Readonly<Record<string, unknown>>): TrackedPayload => {
  const changed = new Set(Object.keys(fields));
  const kept = Object.entries(payload).filter(([key]) => !changed.has(key));
  const set = Object.entries(fields).filter(([, value]) => value !== undefined);
  return Object.fromEntries([...kept, ...set]) as TrackedPayload;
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
  base: TrackedPayload,
  local: TrackedPayload,
  remote: TrackedPayload,
): { readonly conflicts: readonly string[]; readonly merged: TrackedPayload } => {
  const merged: Record<string, unknown> = {};
  const conflicts: string[] = [];
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    const localChanged = !sameJson(local[key], base[key]);
    const remoteChanged = !sameJson(remote[key], base[key]);
    const winner = localChanged && !(remoteChanged && !sameJson(local[key], remote[key])) ? local : remote;
    if (localChanged && remoteChanged && !sameJson(local[key], remote[key])) conflicts.push(key);
    if (key in winner) merged[key] = winner[key];
  }
  return { conflicts, merged: merged as TrackedPayload };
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

/** The Project an unattributed row belongs to: the window's (VS Code, get-or-create), else the one at its cwd's git repo root (a worktree or subfolder maps to it) or at its cwd, with its directories; none for an inheriting row. */
const resolveProjectOfRow = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  row: HistoryEntry,
  inherits: boolean,
): Effect.Effect<string | undefined> =>
  inherits
    ? Effect.succeed(undefined)
    : Effect.gen(function* () {
        const window = yield* ensureWorkspaceProject(registry, row.cwd);
        if (window !== undefined) return window;
        const options = { windowOnly: registry.get(sessionListScopeAtom)._tag === 'Cwd' };
        const spawner = gitSpawners.get(launchTarget);
        // Without a spawner (a persister not started by the Host) git cannot map the folder: the cwd itself is matched.
        return spawner === undefined
          ? inferProject(registry.get(projectsAtom), row, options)?.id
          : (yield* inferProjectInRepo(registry.get(projectsAtom), row, options).pipe(
              Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            )).project?.id;
      });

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
          : yield* resolveProjectOfRow(registry, launchTarget, row, inheritFrom !== undefined));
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
    let payload: TrackedPayload = record;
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
            Effect.logWarning('tracked sessions persist failed', Redacted.make(cause)).pipe(
              annotateLaunchTargetLogs(launchTarget),
            ),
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
export const startTrackedSessions = Effect.fn('startTrackedSessions')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
) {
  // A fresh persistence starts from what the hub has, not from what an earlier one knew.
  resetTrackedSessionWrites(launchTarget);
  const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
  if (Option.isSome(spawner)) gitSpawners.set(launchTarget, spawner.value);
  else gitSpawners.delete(launchTarget);
  return registry.subscribe(backendHarnessSnapshotAtom(launchTarget), () => {
    enqueue(launchTarget, cache => persistChanged(registry, launchTarget, cache));
  });
});

/**
 * Resolves once the launch target's queued writes have been attempted: whatever of its rows is not in the hub yet is
 * written first. Write failures are caught and logged by the persister, and an edit can end conflict-pending, so this does
 * not guarantee the row is in the hub; a caller's hub operation on a row must still tolerate it missing. For a caller that
 * wants a row it just added to be known to the hub (adopting a session into a Workstream) without waiting for the next
 * notification.
 */
export const afterTrackedWrites = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
): Effect.Effect<void> =>
  Effect.promise(() => enqueue(launchTarget, cache => persistChanged(registry, launchTarget, cache)));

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
