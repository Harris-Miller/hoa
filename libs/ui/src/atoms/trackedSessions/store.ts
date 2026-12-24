import type { HistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { decodeHistoryEntry, encodeHistoryEntry } from '@lib/orchestration/harness/historyEntry';
import { annotateLaunchTargetLogs } from '@lib/orchestration/harness/sessionTelemetry';
/**
 * What the tracked-sessions module knows per launch target (write queue, `lastWritten`, the hub's revision and payload per
 * row, pending creates) and the pure helpers over it. Implementation: import `./index.ts` from outside this directory.
 */
import type { StoreTrackedSession, TrackedSessionPayload } from '@lib/orchestration/protocol';
import { Effect, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { hubStore } from '../../host/hubStore.ts';
import { rowInSessionListScope } from '../../host/sessionListScope.ts';
import { pinnedSessionsAtom, pinsLoadedAtom } from '../pinsState.atoms.ts';
import { activeProjectsAtom, windowProjectIdAtom, workspaceFilesAtom } from '../projectsState.atoms.ts';
import { sessionListScopeAtom } from '../sessionListScope.atoms.ts';
import { ownedSessionKeysAtom } from '../workstreamsState.atoms.ts';

export type TrackedPayload = TrackedSessionPayload;

/** A Session History row as stored: encoded (`historyEntry.ts`), without the live-only `unavailable` marker. */
export const trackedRecordOf = ({ unavailable: _unavailable, ...row }: HistoryEntry): TrackedPayload =>
  encodeHistoryEntry(row) as TrackedPayload;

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

/** What the store knows per launch target: its write queue, `lastWritten` (sessionId -> fingerprint), and the hub's revision and payload per row. */
export type TargetTracked = {
  writes: Promise<void>;
  lastWritten: Map<string, string>;
  revisions: Map<string, string>;
  bases: Map<string, TrackedPayload>;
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

/** A hub row as a Session History row: its stored record decoded, plus the Project and Reopen cwd the hub holds. */
export const historyEntryOf = (row: StoreTrackedSession): HistoryEntry => ({
  ...decodeHistoryEntry(row.payload),
  ...(row.projectId === null ? {} : { projectId: row.projectId }),
  ...(typeof row.reopenCwd === 'string' ? { reopenCwd: row.reopenCwd } : {}),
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
export const fetchSnapshot = (launchTarget: AgentLaunchTarget) => hubStore.listTrackedSessions({ launchTarget });

/** The pins among a complete launch-target snapshot, in pin order. */
export const mirrorPins = (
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
export const noteHubRows = (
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
  mirrorPins(registry, launchTarget, rows);
};

/** Remember a saved row as what the hub has now. */
export const noteSaved = (cache: TargetTracked, saved: StoreTrackedSession): void => {
  cache.revisions.set(saved.sessionId, saved.revision);
  cache.bases.set(saved.sessionId, saved.payload);
  cache.lastWritten.set(saved.sessionId, fingerprint(historyEntryOf(saved)));
  cache.pending.delete(saved.sessionId);
};
