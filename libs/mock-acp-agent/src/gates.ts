import { untilAborted } from './abort.ts';

/**
 * Named release points. A gate is an agent-global latch: releasing before anyone waits still lets a later wait pass,
 * and once released it stays open for every later turn and session of this process.
 */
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
      untilAborted(signal, done => {
        if (released.has(name)) {
          done();
          return () => undefined;
        }
        const set = waiters.get(name) ?? new Set<() => void>();
        waiters.set(name, set);
        set.add(done);
        return () => {
          set.delete(done);
        };
      }),
  };
};
