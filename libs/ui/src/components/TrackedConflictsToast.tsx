import { RegistryContext, useAtomValue } from '@effect/atom-react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Snackbar from '@mui/material/Snackbar';
import { Effect, Redacted } from 'effect';
import { useContext, useState } from 'react';
import type { FC } from 'react';

import { trackedConflictDismissed, trackedConflictRetried } from '../analytics/catalog.ts';
import { trackEvent } from '../analytics/trackEvent.ts';
import { dismissTrackedConflict, retryTrackedConflict, trackedConflictsAtom } from '../atoms/trackedSessions/index.ts';
import { hostRuntime } from '../hostRuntime.ts';

/**
 * A session edit of this window lost to another window's change to the same field: the other value was kept and this
 * window's value waits here. Retry applies only those fields on top of what the hub holds now; "Keep theirs" gives the edit
 * up. It stays until the user chooses (or a newer edit of the same field is saved), so a pending edit is never lost silently.
 */
export const TrackedConflictsToast: FC = () => {
  const registry = useContext(RegistryContext);
  const conflicts = useAtomValue(trackedConflictsAtom);
  const [retrying, setRetrying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [conflict] = conflicts;
  if (conflict === undefined) return null;
  const more = conflicts.length - 1;
  const retry = () => {
    setRetrying(true);
    setFailed(false);
    hostRuntime
      .runPromise(
        retryTrackedConflict(registry, conflict).pipe(
          trackEvent(trackedConflictRetried(), outcome => outcome === 'saved'),
          Effect.withSpan('retryTrackedConflict', { root: true }),
        ),
      )
      .then(outcome => {
        setFailed(outcome === 'kept');
      })
      .catch((error: unknown) => {
        setFailed(true);
        return hostRuntime.runPromise(Effect.logWarning('tracked conflict retry failed', Redacted.make(error)));
      })
      .finally(() => {
        setRetrying(false);
      });
  };
  return (
    <Snackbar anchorOrigin={{ horizontal: 'center', vertical: 'top' }} open>
      <Alert
        action={
          <>
            <Button color="inherit" disabled={retrying} onClick={retry} size="small">
              Retry mine
            </Button>
            <Button
              color="inherit"
              disabled={retrying}
              onClick={() => {
                setFailed(false);
                hostRuntime
                  .runPromise(
                    Effect.sync(() => {
                      dismissTrackedConflict(registry, conflict);
                    }).pipe(
                      trackEvent(trackedConflictDismissed()),
                      Effect.withSpan('dismissTrackedConflict', { root: true }),
                    ),
                  )
                  .catch(() => undefined);
              }}
              size="small"
            >
              Keep theirs
            </Button>
          </>
        }
        severity={failed ? 'error' : 'warning'}
        variant="filled"
      >
        {failed
          ? 'Could not save your change yet; it is still pending.'
          : `Another window changed the same ${conflict.keys.join(', ')} of a session. Its value was kept.`}
        {more > 0 ? ` (${more} more)` : ''}
      </Alert>
    </Snackbar>
  );
};
