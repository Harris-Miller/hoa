import { checkNodePrerequisite, isNodePrerequisiteMet } from '@lib/orchestration/harness/nodePrerequisite';
import type { NodePrerequisite } from '@lib/orchestration/harness/nodePrerequisite';
/** Blocking bootstrap gate: require a global Node >= 22.16 (npm is checked where managed runtimes are downloaded). Cannot be dismissed; Retry re-runs the check. */
import { useCallback, useState } from 'react';
import type { FC, ReactNode } from 'react';

import { hostRuntime } from '../hostRuntime.ts';
import { NodeRequiredDialogView } from './gateDialogViews.tsx';
import { GateProgress } from './startupGateParts.tsx';
import { useOpenExternalUrl } from './useOpenExternalUrl.ts';
import { useStartupTask } from './useStartupTask.ts';

export const NODE_DOWNLOAD_URL = 'https://nodejs.org/en/download';

type GatePhase =
  | { readonly _tag: 'checking' }
  | { readonly _tag: 'failed'; readonly result: NodePrerequisite }
  | { readonly _tag: 'ready' };

export const NodePrerequisiteGate: FC<{ readonly children: ReactNode }> = ({ children }) => {
  const [phase, setPhase] = useState<GatePhase>({ _tag: 'checking' });

  const probe = useCallback(async () => {
    setPhase({ _tag: 'checking' });
    const result = await hostRuntime.runPromise(checkNodePrerequisite());
    setPhase(isNodePrerequisiteMet(result) ? { _tag: 'ready' } : { _tag: 'failed', result });
  }, []);

  useStartupTask(probe, [probe]);

  const { error: openError, open: openDownload } = useOpenExternalUrl(NODE_DOWNLOAD_URL);

  if (phase._tag === 'ready') {
    return children;
  }
  if (phase._tag === 'checking') {
    return <GateProgress label="Checking for Node.js…" />;
  }

  return (
    <NodeRequiredDialogView
      onDownload={() => {
        openDownload().catch(() => undefined);
      }}
      onRetry={() => {
        probe().catch(() => undefined);
      }}
      openError={openError}
      result={phase.result}
    />
  );
};
