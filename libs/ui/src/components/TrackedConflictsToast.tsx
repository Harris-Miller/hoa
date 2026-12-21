import { RegistryContext, useAtomValue } from '@effect/atom-react';
import { Effect, Redacted } from 'effect';
import { useContext, useEffect, useState } from 'react';
import type { FC } from 'react';
import { toast } from 'sonner';

import { trackedConflictDismissed, trackedConflictRetried } from '../analytics/catalog.ts';
import { trackEvent } from '../analytics/trackEvent.ts';
import { dismissTrackedConflict, retryTrackedConflict, trackedConflictsAtom } from '../atoms/trackedSessions/index.ts';
import { hostRuntime } from '../hostRuntime.ts';
import { TrackedConflictToastView } from './TrackedConflictToastView.tsx';

/**
 * A session edit of this window lost to another window's change to the same field: the other value was kept and this
 * window's value waits here. Retry applies only those fields on top of what the hub holds now; "Keep theirs" gives the edit
 * up. It stays until the user chooses (or a newer edit of the same field is saved), so a pending edit is never lost silently.
 */
const TOAST_ID = 'tracked-conflict';

export const TrackedConflictsToast: FC = () => {
  const registry = useContext(RegistryContext);
  const conflicts = useAtomValue(trackedConflictsAtom);
  const [retrying, setRetrying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [conflict] = conflicts;
  const more = conflicts.length - 1;
  const retry = () => {
    if (conflict === undefined) return;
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
  const keepTheirs = () => {
    if (conflict === undefined) return;
    setFailed(false);
    hostRuntime
      .runPromise(
        Effect.sync(() => {
          dismissTrackedConflict(registry, conflict);
        }).pipe(trackEvent(trackedConflictDismissed()), Effect.withSpan('dismissTrackedConflict', { root: true })),
      )
      .catch(() => undefined);
  };
  const message =
    conflict === undefined
      ? ''
      : `${
          failed
            ? 'Could not save your change yet; it is still pending.'
            : `Another window changed the same ${conflict.keys.join(', ')} of a session. Its value was kept.`
        }${more > 0 ? ` (${more} more)` : ''}`;

  // Sonner content is a snapshot: the same id is shown again whenever what it displays changes, which updates it in place.
  // It never auto-hides and cannot be swiped away: only a resolution action (or a newer edit) clears it.
  useEffect(() => {
    if (conflict === undefined) {
      toast.dismiss(TOAST_ID);
      return;
    }
    toast.custom(
      () => (
        <TrackedConflictToastView
          failed={failed}
          message={message}
          onKeepTheirs={keepTheirs}
          onRetry={retry}
          retrying={retrying}
        />
      ),
      { dismissible: false, duration: Infinity, id: TOAST_ID },
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- handlers close over `conflict`, `registry`: re-shown with them
  }, [conflict, failed, message, retrying, registry]);
  useEffect(
    () => () => {
      toast.dismiss(TOAST_ID);
    },
    [],
  );
  return null;
};
