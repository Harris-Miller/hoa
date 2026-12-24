import { compareHistoryEntries } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { MOUNTED_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
/** Pinned sessions: a column of the Hub store's Tracked session rows, per launch target, kept current by `harnessHydration.ts`. */
import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { visibleListedSessionHistoryAtom } from './listedCwds.atoms.ts';
import { pinnedSessionsAtom } from './pinsState.atoms.ts';
import { pinTracked, unpinTracked } from './trackedSessions/index.ts';

export { pinnedSessionsAtom, pinsLoadedAtom } from './pinsState.atoms.ts';
export type { PinnedSession } from './pinsState.atoms.ts';

/**
 * Visible pinned rows across launch targets, in Session History order. Hidden archived pins stay stored, as do pins
 * of sessions this host does not list (not in a listed Project): hidden here, never removed.
 */
export const pinnedEntriesAtom = Atom.make(get => {
  const pinnedIds = new Map(
    MOUNTED_AGENT_LAUNCH_TARGETS.map(launchTarget => [
      launchTarget,
      new Set(get(pinnedSessionsAtom(launchTarget)).map(pin => pin.sessionId)),
    ]),
  );
  return get(visibleListedSessionHistoryAtom)
    .filter((entry: UnifiedHistoryEntry) => pinnedIds.get(entry.launchTarget)?.has(entry.sessionId) === true)
    .sort(compareHistoryEntries);
}).pipe(Atom.keepAlive);

/** Drops pins in the hub and in state, behind the launch target's queue. No-op until pins are loaded; failures only warn. */
export const removePins = Effect.fn('removePins')(function* (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  sessionIds: readonly string[],
) {
  yield* unpinTracked(registry, launchTarget, sessionIds);
});

export type PinTarget = {
  readonly launchTarget: AgentLaunchTarget;
  readonly sessionId: string;
};

export const createPinnedSessionsAtoms = ({ atomRuntime }: Pick<HostRuntimeBag, 'atomRuntime'>) => {
  const pinSessionAtomFn = atomRuntime
    .fn(
      Effect.fn('pinSessionAtomFn')(function* (arg: PinTarget, get: Atom.FnContext) {
        yield* pinTracked(get.registry, arg.launchTarget, arg.sessionId);
      }),
    )
    .pipe(Atom.keepAlive);

  const unpinSessionAtomFn = atomRuntime
    .fn(
      Effect.fn('unpinSessionAtomFn')(function* (arg: PinTarget, get: Atom.FnContext) {
        yield* removePins(get.registry, arg.launchTarget, [arg.sessionId]);
      }),
    )
    .pipe(Atom.keepAlive);

  return { pinSessionAtomFn, unpinSessionAtomFn };
};
