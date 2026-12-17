import { RegistryContext } from '@effect/atom-react';
import { Effect } from 'effect';
import { useContext, useEffect, useState } from 'react';
import type { FC, ReactNode } from 'react';

import { hydrateHarnessCaches } from '../atoms/harnessHydration.ts';
import { hostRuntime } from '../hostRuntime.ts';
import { GateProgress } from './startupGateParts.tsx';

export const HarnessCacheGate: FC<{ readonly children: ReactNode }> = ({ children }) => {
  const registry = useContext(RegistryContext);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    hostRuntime
      .runPromise(hydrateHarnessCaches(registry))
      .then(stop => {
        if (cancelled) stop();
        else unsubscribe = stop;
      })
      .catch((error: unknown) => hostRuntime.runPromise(Effect.logWarning('harness hydrate failed', error)))
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [registry]);
  if (ready) return children;
  return <GateProgress label="Loading sessions…" />;
};
