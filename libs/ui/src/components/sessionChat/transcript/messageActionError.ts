import type { RewindRefusalReason } from '@lib/effect-acp';

import {
  SessionRewindCursorUnavailable,
  SessionRewindRefused,
  SessionRewindRunningTurn,
} from '../../../atoms/sessionLifecycle.ts';
import { ImageAttachmentRejected } from '../../../host/composerImageAttachment.ts';

const WAIT_FOR_TURN = 'Wait for the current turn to finish';
const CANNOT_REWIND_HERE = 'The agent could not rewind to this point';

const REFUSED: Record<RewindRefusalReason, string> = {
  backgroundWork: 'Background work is still running',
  beforeCompaction: 'Rewind is not possible past a compaction — fork from an earlier message instead',
  busy: WAIT_FOR_TURN,
  persistFailed: CANNOT_REWIND_HERE,
  providerRefused: CANNOT_REWIND_HERE,
};

/** Plain, user-facing message for a failed Edit from here (image preflight) or its Rewind. */
export const rewindErrorMessage = (error: unknown): string => {
  if (error instanceof ImageAttachmentRejected) return error.message;
  if (error instanceof SessionRewindRunningTurn) return WAIT_FOR_TURN;
  if (error instanceof SessionRewindCursorUnavailable) return 'This point can no longer be rewound to';
  if (error instanceof SessionRewindRefused) return REFUSED[error.reason];
  return 'Could not rewind the session';
};
