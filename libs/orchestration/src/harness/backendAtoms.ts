/** Per-launch-target Harness atom families besides the snapshot (`harnessSnapshot.ts`). */
import type { CommandCatalogDocument } from '@lib/hoa-home';
import { Atom } from 'effect/reactivity';

import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import type { ConfigOptionIndex } from './configProbe.ts';

/** Every command and skill a launch target has advertised (glossary: Command catalog); hydrated from the cache, grown by sessions. */
export const commandCatalogAtom = Atom.family((launchTarget: AgentLaunchTarget) =>
  Atom.make<CommandCatalogDocument>({ commands: [] }).pipe(
    Atom.withLabel(`commandCatalog:${launchTarget}`),
    Atom.keepAlive,
  ),
);

export const configOptionIndexAtom = Atom.family((launchTarget: AgentLaunchTarget) =>
  Atom.make<ConfigOptionIndex | undefined>(undefined).pipe(
    Atom.withLabel(`configOptionIndex:${launchTarget}`),
    Atom.keepAlive,
  ),
);

/**
 * Whether the provider's backend may run. `stopped` blocks start (disabled / stopping); only an explicit
 * transition back to `running` plus a start can spawn it again. Step 6 drives this from `providerEnabled`.
 */
export type BackendDesiredState = 'running' | 'stopped';

export const backendDesiredStateAtom = Atom.family((launchTarget: AgentLaunchTarget) =>
  Atom.make<BackendDesiredState>('running').pipe(Atom.withLabel(`backendDesired:${launchTarget}`), Atom.keepAlive),
);
