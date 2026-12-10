/**
 * The cwd a `session/load` or `session/resume` is sent: the stored one, unless that directory is gone (a deleted git
 * worktree). Then the owning Project's cwd stands in for that one call (`sessions.cwd` is never changed). Existence is
 * decided only by a definite "no": a host that cannot tell (a path its filesystem scope refuses) keeps the stored cwd, the
 * behavior before this fallback existed. Whether the agent accepts a different cwd is the agent's to say: its refusal is
 * reported by the caller, see {@link fallbackFailureMessage}.
 */
import { Effect } from 'effect';
import { FileSystem } from 'effect/FileSystem';

import { resolveProject } from './projectResolution.ts';
import type { Project, WorkspaceFileStates } from './projectResolution.ts';

export type LoadCwd =
  | { readonly _tag: 'Stored' }
  | { readonly _tag: 'Fallback'; readonly cwd: string; readonly storedCwd: string }
  | { readonly _tag: 'Unavailable'; readonly message: string };

const exists = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    return yield* fs.exists(path).pipe(Effect.map(found => (found ? ('yes' as const) : ('no' as const))));
  }).pipe(Effect.catchCause(() => Effect.succeed('unknown' as const)));

/** `project` is the Project the session is stored under (`undefined`: none, or it was deleted). */
export const resolveLoadCwd = Effect.fn('resolveLoadCwd')(function* (
  storedCwd: string,
  project: Project | undefined,
  states: WorkspaceFileStates,
) {
  if ((yield* exists(storedCwd)) !== 'no') return { _tag: 'Stored' } as const satisfies LoadCwd;
  const resolved = project === undefined ? undefined : resolveProject(project, states);
  if (resolved?._tag !== 'Ready' || (yield* exists(resolved.cwd)) !== 'yes') {
    return {
      _tag: 'Unavailable',
      message: `The session's folder ${storedCwd} no longer exists, and ${
        project === undefined ? 'its Project is gone' : 'its Project folder is not available'
      }, so it cannot be reopened.`,
    } as const satisfies LoadCwd;
  }
  return { _tag: 'Fallback', cwd: resolved.cwd, storedCwd } as const satisfies LoadCwd;
});

/** What a user reads when the agent refused the fallback cwd. */
export const fallbackFailureMessage = (used: Extract<LoadCwd, { readonly _tag: 'Fallback' }>): string =>
  `The session's folder ${used.storedCwd} no longer exists. Reopening it from its Project folder ${used.cwd} failed: the agent may not accept a different folder.`;
