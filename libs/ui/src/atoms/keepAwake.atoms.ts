import { MOUNTED_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import { backendHarnessSnapshotAtom } from '@lib/orchestration/harness/harnessSnapshot';
/**
 * Keep-awake controller: holds the Keep-awake hold while any agent is working and the Keep awake User setting is on.
 * Lives in `@lib/ui` so desktop and VS Code behave identically; only the spawned command is per-OS.
 */
import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';

import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { hostKeepAwakeHoldCommand, runKeepAwake } from '../host/keepAwake.ts';
import type { KeepAwakeInput } from '../host/keepAwake.ts';

export type { KeepAwakeInput } from '../host/keepAwake.ts';
export { runKeepAwake } from '../host/keepAwake.ts';

export const createKeepAwakeAtoms = (
  runtime: HostRuntimeBag['atomRuntime'],
  settings: { readonly keepAwakeEnabledAtom: Atom.Atom<boolean> },
) => {
  const keepAwakeInputAtom = Atom.make((get): KeepAwakeInput => ({
    enabled: get(settings.keepAwakeEnabledAtom),
    snapshots: MOUNTED_AGENT_LAUNCH_TARGETS.map(launchTarget => get(backendHarnessSnapshotAtom(launchTarget))),
  }));

  return {
    /** Mount for the app's lifetime (`KeepAwakeMount`). */
    keepAwakeAtom: runtime.atom(get => runKeepAwake(get.stream(keepAwakeInputAtom))),
    /** Whether this Host can hold the computer awake (probed once per atom; `runKeepAwake` probes on its own). */
    keepAwakeSupportedAtom: runtime.atom(Effect.map(hostKeepAwakeHoldCommand(), command => command !== undefined)),
  };
};
