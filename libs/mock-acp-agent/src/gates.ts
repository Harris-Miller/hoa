/** Named release points. A gate is a latch: releasing before anyone waits still lets a later wait pass. */
export type Gates = {
  readonly release: (name: string) => void;
  /** Resolves `true` when released, `false` when `signal` aborts first. */
  readonly wait: (name: string, signal: AbortSignal) => Promise<boolean>;
};

export const makeGates = (): Gates => {
  const released = new Set<string>();
  const waiters = new Map<string, Set<() => void>>();

  return {
    release: name => {
      released.add(name);
      for (const wake of waiters.get(name) ?? []) {
        wake();
      }
      waiters.delete(name);
    },
    wait: (name, signal) =>
      new Promise<boolean>(resolve => {
        if (released.has(name)) {
          resolve(true);
          return;
        }
        if (signal.aborted) {
          resolve(false);
          return;
        }
        const set = waiters.get(name) ?? new Set<() => void>();
        waiters.set(name, set);
        // Settling twice is a no-op, so a stale waiter left behind by an abort is harmless.
        set.add(() => {
          resolve(true);
        });
        signal.addEventListener(
          'abort',
          () => {
            resolve(false);
          },
          { once: true },
        );
      }),
  };
};
