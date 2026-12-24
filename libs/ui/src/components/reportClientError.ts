import { describeError } from '@lib/orchestration/harness/requestError';
import { toast } from 'sonner';

export const TOAST_DURATION_MS = 6000;

const CLIENT_ERROR_TOAST_ID = 'client-error';

/** One host-level error reporter: shows the message as a toast. A newer error replaces the one on screen. */
export const reportClientError = (error: unknown): void => {
  toast.error(describeError(error), { closeButton: true, duration: TOAST_DURATION_MS, id: CLIENT_ERROR_TOAST_ID });
};
