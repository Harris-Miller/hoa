import { useAtomSet } from '@effect/atom-react';
import type { AcpBootstrapPhase } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { HarnessFailure } from '@lib/orchestration/harness/harnessFailure';
import { cn } from 'cn';
import type { FC } from 'react';

import { Badge } from '#ui/badge';
import { badgeVariants } from '#ui/badge-variants';
import { Button } from '#ui/button';

import { restartBackendAtomFn } from '../atoms/boundHarnessAtoms.ts';
import { writeTextToClipboard } from '../host/writeTextToClipboard.ts';
import { hostRunPromise } from '../hostRuntime.ts';
import { DiagnosticEntry, DiagnosticPre } from './developerPanel/DiagnosticEntry.tsx';

export type ProviderPhaseEntry = {
  readonly failure: HarnessFailure | undefined;
  readonly label: string;
  readonly launchTarget: AgentLaunchTarget;
  readonly phase: AcpBootstrapPhase;
};

const phaseClass = (phase: AcpBootstrapPhase): string => {
  switch (phase) {
    case 'connecting':
    case 'initialized':
    case 'usable':
      return 'bg-warning/15 text-warning-foreground';
    case 'error':
      return 'bg-destructive/15 text-destructive';
    case 'ready':
      return 'bg-success/15 text-success-foreground';
    default:
      return '';
  }
};

/** Phase chip and error details for one provider. Shared by Settings → Providers and Provider State. */
export const ProviderPhaseStatus: FC<{ readonly entry: ProviderPhaseEntry }> = ({ entry }) => {
  const restartBackend = useAtomSet(restartBackendAtomFn, { mode: 'promise' });
  const errorText = entry.failure?.message;

  return (
    <div className="flex flex-col gap-1.5">
      <div>
        {entry.phase === 'error' ? (
          <button
            className={cn(badgeVariants({ variant: 'outline' }), phaseClass(entry.phase), 'cursor-pointer')}
            onClick={() => {
              restartBackend(entry.launchTarget).catch(() => undefined);
            }}
            type="button"
          >
            {entry.label}: {entry.phase}
          </button>
        ) : (
          <Badge className={phaseClass(entry.phase)} variant="outline">
            {entry.label}: {entry.phase}
          </Badge>
        )}
      </div>
      {errorText !== undefined ? (
        <DiagnosticEntry
          action={
            <Button
              onClick={() => {
                hostRunPromise(writeTextToClipboard(errorText)).catch(() => undefined);
              }}
              size="sm"
              variant="ghost"
            >
              copy
            </Button>
          }
          title="Expand to view error message"
        >
          <DiagnosticPre>{errorText}</DiagnosticPre>
        </DiagnosticEntry>
      ) : null}
    </div>
  );
};
