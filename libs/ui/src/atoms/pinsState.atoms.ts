import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
/** Session pins as the Hub store holds them (a column of the Tracked session row), per launch target. State only: the verbs are in `pinnedSessions.atoms.ts`. Why this is a separate file: `docs/adr/0017-read-side-state-files-keep-entity-verbs-acyclic.md`. */
import { Atom } from 'effect/reactivity';

/** One pinned session. `cwd` is the row's, for display; order is the pin order. */
export type PinnedSession = { readonly cwd: string; readonly sessionId: string };

export const pinnedSessionsAtom = Atom.family((launchTarget: AgentLaunchTarget) =>
  Atom.make<readonly PinnedSession[]>([]).pipe(Atom.withLabel(`pinnedSessions:${launchTarget}`), Atom.keepAlive),
);

/** True once this target's pins were read from the Hub store. Stays false while the hub is unavailable, so Pin / Unpin stay disabled. */
export const pinsLoadedAtom = Atom.family((launchTarget: AgentLaunchTarget) =>
  Atom.make(false).pipe(Atom.withLabel(`pinsLoaded:${launchTarget}`), Atom.keepAlive),
);
