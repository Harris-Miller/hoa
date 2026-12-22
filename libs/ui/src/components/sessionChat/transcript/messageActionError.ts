import type { SessionRewindRefused } from '../../../atoms/sessionLifecycle.ts';

const REFUSED: Record<SessionRewindRefused['reason'], string> = {
  backgroundWork: 'Background work is still running',
  beforeCompaction: 'The agent could not rewind to this point',
  busy: 'Wait for the current turn to finish',
  persistFailed: 'The agent could not rewind to this point',
  providerRefused: 'The agent could not rewind to this point',
};

/** Plain, user-facing message for a failed Rewind (typed errors from `rewindSession`). */
export const rewindErrorMessage = (error: unknown): string => {
  const tagged = error as { readonly _tag?: string; readonly reason?: SessionRewindRefused['reason'] } | null;
  if (tagged?._tag === 'SessionRewindRunningTurn') return 'Wait for the current turn to finish';
  if (tagged?._tag === 'SessionRewindRefused' && tagged.reason !== undefined) return REFUSED[tagged.reason];
  return 'Could not rewind the session';
};
