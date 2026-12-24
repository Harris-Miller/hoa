import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
/**
 * Workstreams: the Hub store's Workstreams, spanning launch targets, kept current by `harnessHydration.ts`. A session that
 * belongs to a Workstream leaves the Sessions Page lists while Experimental: Workstreams is on; ownership persists
 * while it is off.
 */
import type { StoreWorkstream as Workstream, StoreSessionRef as WorkstreamSession } from '@lib/orchestration/protocol';
import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { HoaStateUnavailable } from '../host/hoaStateUnavailable.ts';
import { hubStore } from '../host/hubStore.ts';
import { sessionEntryKey } from '../host/sessionEntryKey.ts';
import { unifiedSessionHistoryAtom } from './backendState.atoms.ts';
import { afterTrackedWrites } from './trackedSessions/index.ts';
import { workstreamsEnabledAtom } from './userSettings/userSettingsDocument.atoms.ts';
import { ownedSessionKeysAtom, workstreamsAtom, workstreamsLoadedAtom } from './workstreamsState.atoms.ts';

export type { Workstream, WorkstreamSession };

export { ownedSessionKeysAtom, workstreamsAtom, workstreamsLoadedAtom };

/** A Virtual session that will join a Workstream when it materializes. Keyed by blob id so a discarded blob never joins. */
export const pendingWorkstreamAtom = Atom.make<{
  readonly blobId: string;
  /** A directory start: the session joins only the Project with exactly its cwd and Additional directories. */
  readonly exactProject?: boolean;
  readonly workstreamId: string;
} | null>(null).pipe(Atom.withLabel('pendingWorkstream'), Atom.keepAlive);

/**
 * Whether a Workstream owns a session with no Project. The Sessions Page lists sessions under their Project, so such a
 * session is reachable only on the Workstreams Page, which therefore stays available while the flag is off.
 */
export const ownsProjectlessSessionAtom = Atom.make((get): boolean => {
  const owned = get(ownedSessionKeysAtom);
  return (
    owned.size > 0 &&
    get(unifiedSessionHistoryAtom).some(entry => entry.projectId === undefined && owned.has(sessionEntryKey(entry)))
  );
}).pipe(Atom.withLabel('ownsProjectlessSession'), Atom.keepAlive);

/** Whether the Workstreams Page (and its switcher) is available: Experimental: Workstreams is on, or it holds the only way to reach a session. */
export const workstreamsAvailableAtom = Atom.make(
  (get): boolean => get(workstreamsEnabledAtom) || get(ownsProjectlessSessionAtom),
).pipe(Atom.withLabel('workstreamsAvailable'), Atom.keepAlive);

/** The keys the Sessions Page leaves out: owned sessions while the Workstreams Page is available, nothing otherwise. */
export const workstreamOwnedKeysAtom = Atom.make((get): ReadonlySet<string> => {
  return get(workstreamsAvailableAtom) ? get(ownedSessionKeysAtom) : new Set<string>();
}).pipe(Atom.keepAlive);

/** `entries` without the sessions Workstreams own (see {@link workstreamOwnedKeysAtom}). */
export const withoutWorkstreamOwned = (
  entries: readonly UnifiedHistoryEntry[],
  owned: ReadonlySet<string>,
): readonly UnifiedHistoryEntry[] =>
  owned.size === 0 ? entries : entries.filter(entry => !owned.has(sessionEntryKey(entry)));

/** Rereads the Hub store's Workstreams into state. */
export const refreshWorkstreams = Effect.fn('refreshWorkstreams')(function* (registry: AtomRegistry.AtomRegistry) {
  const workstreams = yield* hubStore.listWorkstreams({});
  registry.set(workstreamsAtom, workstreams);
  registry.set(workstreamsLoadedAtom, true);
  return workstreams;
});

/** Fails until the Workstreams were read (the hub is unavailable), so nothing is written blind. */
const requireWorkstreamsLoaded = (registry: AtomRegistry.AtomRegistry) =>
  registry.get(workstreamsLoadedAtom) ? Effect.void : Effect.die(HoaStateUnavailable.for('Workstreams'));

/** Runs one Workstream change in the hub, then rereads the Workstreams. */
export const mutateWorkstreams = <A, E>(registry: AtomRegistry.AtomRegistry, change: Effect.Effect<A, E>) =>
  requireWorkstreamsLoaded(registry).pipe(
    Effect.andThen(change),
    Effect.tap(() => refreshWorkstreams(registry)),
  );

/** Adopt: moves a session into a Workstream (out of any other). */
export const adoptIntoWorkstream = (registry: AtomRegistry.AtomRegistry, id: string, session: WorkstreamSession) =>
  mutateWorkstreams(
    registry,
    // A session this window just created is written to the hub by its launch target's queue: write it now and wait, so the
    // hub knows the session before it is asked to adopt it.
    afterTrackedWrites(registry, session.launchTarget as AgentLaunchTarget).pipe(
      Effect.andThen(hubStore.adoptSession({ ...session, workstreamId: id })),
    ),
  );

/** Orphan: takes a session out of its Workstream (session delete uses it too). */
export const orphanFromWorkstream = (registry: AtomRegistry.AtomRegistry, session: WorkstreamSession) =>
  mutateWorkstreams(registry, hubStore.orphanSession(session));
