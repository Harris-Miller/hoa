import { PathState } from '@lib/context-services';
import type { PathStateValue } from '@lib/context-services';
import { invoke } from '@tauri-apps/api/core';
import { Effect, Layer } from 'effect';

/**
 * Tauri Live for {@link PathState}: the `path_state` Rust command, which asks the OS directly. `plugin-fs` cannot, since
 * it refuses a path outside its scope (outside `$HOME`) with an error no different from other failures. An invoke that
 * fails, or answers anything else, is `inaccessible`.
 */
export const PathStateLive = Layer.succeed(PathState, {
  stateOf: (path: string) =>
    Effect.tryPromise(() => invoke<unknown>('path_state', { path })).pipe(
      Effect.map((state): PathStateValue => (state === 'present' || state === 'absent' ? state : 'inaccessible')),
      Effect.catch(() => Effect.succeed('inaccessible' as const)),
    ),
});
