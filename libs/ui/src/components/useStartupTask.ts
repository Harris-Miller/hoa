import { useEffect } from 'react';
import type { DependencyList } from 'react';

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
