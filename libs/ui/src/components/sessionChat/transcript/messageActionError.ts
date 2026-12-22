import type { RewindRefusalReason } from '@lib/effect-acp';
import { Predicate } from 'effect';

import type { SessionRewindRefused } from '../../../atoms/sessionLifecycle.ts';

const REFUSED: Record<RewindRefusalReason, string> = {
  backgroundWork: 'Background work is still running',
  beforeCompaction: 'Rewind is not possible past a compaction — fork from an earlier message instead',
  busy: 'Wait for the current turn to finish',
  persistFailed: 'The agent could not rewind to this point',
  providerRefused: 'The agent could not rewind to this point',
};

const isRefused = (error: unknown): error is SessionRewindRefused => Predicate.isTagged(error, 'SessionRewindRefused');

/** Plain, user-facing message for a failed Rewind (typed errors from `rewindSession`). */
export const rewindErrorMessage = (error: unknown): string => {
  if (Predicate.isTagged(error, 'SessionRewindRunningTurn')) return 'Wait for the current turn to finish';
  if (Predicate.isTagged(error, 'SessionRewindCursorUnavailable')) return 'This point can no longer be rewound to';
  if (isRefused(error)) return REFUSED[error.reason];
  return 'Could not rewind the session';
};
