import type { Effect } from 'effect';
import { Context } from 'effect';

/**
 * What a Host can say about a path: `present`, `absent` (the Host looked and it is not there), or `inaccessible` (the Host
 * could not look: a permission or scope refusal, or any other failure). Callers never read `inaccessible` as `absent`.
 */
export type PathStateValue = 'absent' | 'inaccessible' | 'present';

/**
 * The host capability to tell a missing path from one that cannot be checked. `FileSystem.exists` cannot: a Host maps
 * its refusal to `false` (VS Code) or to a failure that is not distinguishable from other errors (Tauri outside `$HOME`).
 * Never fails: every failure is `inaccessible`.
 */
export interface PathState {
  readonly stateOf: (path: string) => Effect.Effect<PathStateValue>;
}

export const PathState = Context.Service<PathState>('PathState');
