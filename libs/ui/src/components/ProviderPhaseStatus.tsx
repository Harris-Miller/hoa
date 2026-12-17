import { useAtomSet } from '@effect/atom-react';
import type { FC } from 'react';

import { Badge, badgeVariants } from '#ui/badge';
import { Button } from '#ui/button';
import { cn } from '#ui/hoa/cn';

import { restartBackendAtomFn } from '../atoms/boundHarnessAtoms.ts';
import type { AcpBootstrapPhase } from '../host/acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { isNotSignedIn } from '../host/harnessFailure.ts';
import type { HarnessFailure } from '../host/harnessFailure.ts';
import { writeTextToClipboard } from '../host/writeTextToClipboard.ts';
import { hostRunPromise } from '../hostRuntime.ts';
import { AntigravitySignInControls } from './AntigravitySignInControls.tsx';
import { DiagnosticEntry, DiagnosticPre } from './developerPanel/DiagnosticEntry.tsx';

export type ProviderPhaseEntry = {
  readonly antigravityAuthUrl: string | undefined;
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
    case 'signing-in':
      return 'bg-warning/15 text-warning-foreground';
    case 'error':
      return 'bg-destructive/15 text-destructive';
    case 'ready':
      return 'bg-success/15 text-success-foreground';
    default:
      return '';
  }
};

/** Phase chip, Antigravity sign-in, and error details for one provider. Shared by Settings → Providers and Provider State. */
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
      {entry.launchTarget === 'antigravity-acp' ? (
        <AntigravitySignInControls
          antigravityAuthUrl={entry.antigravityAuthUrl}
          notSignedIn={isNotSignedIn(entry.failure)}
          phase={entry.phase}
        />
      ) : null}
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
