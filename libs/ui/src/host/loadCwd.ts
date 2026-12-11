/**
 * The cwd a `session/load` or `session/resume` is sent: the stored one, unless that directory is gone (a deleted git
 * worktree). Then the owning Project's cwd stands in for that one call (`sessions.cwd` is never changed). Existence comes
 * from the host's {@link PathState}, which tells a path that is not there from one the host cannot check (a filesystem
 * scope or permission refusal). Only `absent` counts as gone: `inaccessible` is never read as missing, so the stored cwd
 * stays (the behavior before this fallback existed), and an `inaccessible` Project folder is tried rather than refused.
 * Whether the agent accepts a different cwd is the agent's to say: its refusal is reported by the caller, see
 * {@link fallbackFailureMessage}.
 */
import { PathState } from '@lib/context-services';
import { Effect } from 'effect';

import { resolveProject } from './projectResolution.ts';
import type { Project, WorkspaceFileStates } from './projectResolution.ts';

export type LoadCwd =
  | { readonly _tag: 'Stored' }
  | { readonly _tag: 'Fallback'; readonly cwd: string; readonly storedCwd: string }
  | { readonly _tag: 'Unavailable'; readonly message: string };

/** `project` is the Project the session is stored under (`undefined`: none, or it was deleted). */
export const resolveLoadCwd = Effect.fn('resolveLoadCwd')(function* (
  storedCwd: string,
  project: Project | undefined,
  states: WorkspaceFileStates,
) {
  const pathState = yield* PathState;
  if ((yield* pathState.stateOf(storedCwd)) !== 'absent') return { _tag: 'Stored' } as const satisfies LoadCwd;
  const resolved = project === undefined ? undefined : resolveProject(project, states);
  if (resolved?._tag !== 'Ready' || (yield* pathState.stateOf(resolved.cwd)) === 'absent') {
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
