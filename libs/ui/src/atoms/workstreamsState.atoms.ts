/** Workstream state read by many modules, kept apart from the verbs in `workstreams.atoms.ts` so the two never import each other in a cycle. Why this is a separate file: `docs/adr/0017-read-side-state-files-keep-entity-verbs-acyclic.md`. */
import type { StoreWorkstream as Workstream } from '@lib/orchestration/protocol';
import { Atom } from 'effect/reactivity';

import { sessionEntryKey } from '../host/sessionEntryKey.ts';

export const workstreamsAtom = Atom.make<readonly Workstream[]>([]).pipe(Atom.withLabel('workstreams'), Atom.keepAlive);

/** True once the Hub store's Workstreams were read. Stays false while the hub is unavailable, so writes stay disabled. */
export const workstreamsLoadedAtom = Atom.make(false).pipe(Atom.withLabel('workstreamsLoaded'), Atom.keepAlive);

/** Keys (`launchTarget:sessionId`) of every session some Workstream owns, whether or not the flag is on. */
export const ownedSessionKeysAtom = Atom.make(
  (get): ReadonlySet<string> => new Set(get(workstreamsAtom).flatMap(ws => ws.sessions.map(sessionEntryKey))),
).pipe(Atom.keepAlive);
