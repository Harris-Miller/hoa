/**
 * Resolves `true` once `start` calls its `done`, or `false` if `signal` aborts first. `start` returns a cleanup that
 * runs on abort, so no timer or waiter is left behind.
 */
export const untilAborted = (signal: AbortSignal, start: (done: () => void) => () => void): Promise<boolean> =>
  new Promise<boolean>(resolve => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    let cleanup = (): void => undefined;
    const onAbort = () => {
      cleanup();
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    cleanup = start(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    });
  });
