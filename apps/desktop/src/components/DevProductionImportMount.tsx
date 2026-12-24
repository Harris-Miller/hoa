import { devAutoPull, hostRunPromise } from '@lib/ui';
import { useEffect } from 'react';
import type { FC } from 'react';

declare const process: { readonly env: Record<string, string | undefined> };

/** HOA Dev pulls production's history once per launch. Renders nothing; a no-op in production. */
export const DevProductionImportMount: FC = () => {
  useEffect(() => {
    // The mock-ACP test build is isolated: it never reads another home.
    if (process.env.HOA_MOCK_ACP !== 'true') {
      hostRunPromise(devAutoPull).catch(() => undefined);
    }
  }, []);
  return null;
};
