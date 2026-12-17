/** Pieces shared by the bootstrap gates: deferred startup work, the progress row, and the error + Retry block. */
import { useEffect } from 'react';
import type { DependencyList, FC } from 'react';

import { Alert } from '#ui/alert';
import { Button } from '#ui/button';
import { Spinner } from '#ui/spinner';

/**
 * Run `task` once per `deps` change, deferred a microtask so it never sets state during render. `isCancelled` turns
 * true on unmount or when `deps` change; check it before applying results. Rejections are swallowed: tasks report
 * their own failures through state.
 */
export const useStartupTask = (task: (isCancelled: () => boolean) => Promise<unknown>, deps: DependencyList): void => {
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        task(() => cancelled).catch(() => undefined);
      }
    });
    return () => {
      cancelled = true;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- deps are the caller's
  }, deps);
};

export const GateProgress: FC<{ readonly label: string }> = ({ label }) => (
  <div className="flex items-center gap-2 p-4 text-sm">
    <Spinner aria-label={label} />
    <span>{label}</span>
  </div>
);

export const GateRetry: FC<{ readonly message: string; readonly onRetry: () => void }> = ({ message, onRetry }) => (
  <div className="flex flex-col gap-2 p-4">
    <Alert variant="destructive">{message}</Alert>
    <Button className="self-start" onClick={onRetry}>
      Retry
    </Button>
  </div>
);
