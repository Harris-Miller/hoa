/**
 * Single writer of the Backend harness snapshot. The read model is exported read-only; every change is a
 * transition applied atomically to the latest value. Transitions must be pure and use their argument — never a
 * snapshot captured earlier (that would overwrite whatever landed in between). After each write, a Pending interaction
 * the transition removed unanswered is cancelled on the agent: transitions only drop them, this is the one place they settle.
 */
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { initialBackendHarnessSnapshot } from './acpSessionBootstrap.ts';
import type { BackendHarnessSnapshot } from './acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { withoutReleasedSessions } from './harnessStateTransitions.ts';
import { cancelDroppedPendingInteractions } from './pendingInteractions.ts';

const writableHarnessSnapshotAtom = Atom.family((launchTarget: AgentLaunchTarget) =>
  Atom.make(initialBackendHarnessSnapshot()).pipe(Atom.withLabel(`harnessSnapshot:${launchTarget}`), Atom.keepAlive),
);

/** Backend harness snapshot for one launch target (read-only; write via {@link updateHarnessSnapshot}). */
export const backendHarnessSnapshotAtom: (launchTarget: AgentLaunchTarget) => Atom.Atom<BackendHarnessSnapshot> =
  writableHarnessSnapshotAtom;

/**
 * Work a launch target holds back from its snapshot (buffered stream text), published by `drain` before any write so the
 * write sees every update that arrived earlier. A drain removes itself first, so its own write does not drain again.
 */
const pendingDrains = new WeakMap<AtomRegistry.AtomRegistry, Map<AgentLaunchTarget, () => void>>();

export const setPendingDrain = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  drain: (() => void) | undefined,
): void => {
  const drains = pendingDrains.get(registry) ?? new Map<AgentLaunchTarget, () => void>();
  pendingDrains.set(registry, drains);
  if (drain === undefined) {
    drains.delete(launchTarget);
  } else {
    drains.set(launchTarget, drain);
  }
};

/**
 * The snapshot with every update that already arrived published: the read for code that decides from the transcript
 * without writing first (a Session verb, a subagent's last message). A plain `registry.get` can miss text still held
 * for its streaming window. Audited: every other reader of the snapshot looks at phase, capabilities, configuration or
 * transcript items a non-chunk update created (which drained first), so only text-dependent decisions need this.
 */
export const committedHarnessSnapshot = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
): BackendHarnessSnapshot => {
  pendingDrains.get(registry)?.get(launchTarget)?.();
  return registry.get(backendHarnessSnapshotAtom(launchTarget));
};

const holdersOf = (snapshot: BackendHarnessSnapshot) => [
  ...Object.values(snapshot.sessions),
  ...Object.values(snapshot.subagents),
];

/** Like {@link updateHarnessSnapshot}, also returning a value computed from the same read. */
export const modifyHarnessSnapshot = <A>(
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  f: (current: BackendHarnessSnapshot) => [result: A, next: BackendHarnessSnapshot],
): A => {
  pendingDrains.get(registry)?.get(launchTarget)?.();
  const [result, before, requested, after] = registry.modify(writableHarnessSnapshotAtom(launchTarget), current => {
    const [value, proposed] = f(current);
    const next = withoutReleasedSessions(proposed);
    return [[value, current, proposed, next] as const, next];
  });
  if (before !== after || requested !== after) {
    // `requested` too: an interaction raised for a released Session is removed here and must still be answered.
    cancelDroppedPendingInteractions([...holdersOf(before), ...holdersOf(requested)], holdersOf(after));
  }
  return result;
};

/** Apply `transition` to the latest snapshot. An identity transition notifies nobody. */
export const updateHarnessSnapshot = (
  registry: AtomRegistry.AtomRegistry,
  launchTarget: AgentLaunchTarget,
  transition: (current: BackendHarnessSnapshot) => BackendHarnessSnapshot,
): void => {
  modifyHarnessSnapshot(registry, launchTarget, current => [undefined, transition(current)]);
};
