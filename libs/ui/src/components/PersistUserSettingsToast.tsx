import { useAtomValue } from '@effect/atom-react';
import { AsyncResult } from 'effect/reactivity';
import { useEffect, useRef } from 'react';
import type { FC } from 'react';
import { toast } from 'sonner';

import { persistUserSettingsAtomFn } from '../atoms/boundHarnessAtoms.ts';
import { TOAST_DURATION_MS } from './reportClientError.ts';

const PERSIST_FAILURE_MESSAGE = 'Failed to save User Settings to disk.';
const TOAST_ID = 'persist-user-settings';

/** Root toast when User settings persist fails (memory stays Success). A dismissed or timed-out failure is not shown again. */
export const PersistUserSettingsToast: FC = () => {
  const persistResult = useAtomValue(persistUserSettingsAtomFn);
  const dismissedFailure = useRef<unknown>(undefined);
  const failure = AsyncResult.isFailure(persistResult) ? persistResult.cause : undefined;

  useEffect(() => {
    if (failure === undefined) {
      toast.dismiss(TOAST_ID);
      return;
    }
    if (failure === dismissedFailure.current) {
      return;
    }
    const markDismissed = () => {
      dismissedFailure.current = failure;
    };
    toast.error(PERSIST_FAILURE_MESSAGE, {
      closeButton: true,
      duration: TOAST_DURATION_MS,
      id: TOAST_ID,
      onAutoClose: markDismissed,
      onDismiss: markDismissed,
    });
  }, [failure]);
  return null;
};
