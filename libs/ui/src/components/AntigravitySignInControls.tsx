import { useAtomSet } from '@effect/atom-react';
import type { FC } from 'react';

import { Button } from '#ui/button';

import { signInAntigravityAtomFn } from '../atoms/boundHarnessAtoms.ts';
import type { AcpBootstrapPhase } from '../host/acpSessionBootstrap.ts';
import { writeTextToClipboard } from '../host/writeTextToClipboard.ts';
import { hostRunPromise } from '../hostRuntime.ts';

type AntigravitySignInControlsProps = {
  readonly antigravityAuthUrl?: string;
  readonly notSignedIn: boolean;
  readonly phase: AcpBootstrapPhase;
};

/** Sign in CTA + auth URL for Antigravity when unsigned or mid Sign in. */
export const AntigravitySignInControls: FC<AntigravitySignInControlsProps> = ({
  antigravityAuthUrl,
  notSignedIn,
  phase,
}) => {
  const signIn = useAtomSet(signInAntigravityAtomFn, { mode: 'promise' });
  const signingIn = phase === 'signing-in';

  if (!notSignedIn && !signingIn && antigravityAuthUrl === undefined) {
    return null;
  }

  return (
    <div className="mt-2 flex flex-col gap-2">
      {notSignedIn ? (
        <div>
          <Button
            onClick={() => {
              signIn(undefined).catch(() => undefined);
            }}
            size="sm"
          >
            Sign in
          </Button>
        </div>
      ) : null}
      {signingIn ? (
        <p className="m-0 text-sm text-muted-foreground">
          Waiting for Google Sign in. A browser window should open; you can also copy the URL below.
        </p>
      ) : null}
      {antigravityAuthUrl !== undefined ? (
        <div className="flex items-start gap-2">
          <span className="flex-1 font-mono text-xs [overflow-wrap:anywhere]">{antigravityAuthUrl}</span>
          <Button
            onClick={() => {
              hostRunPromise(writeTextToClipboard(antigravityAuthUrl)).catch(() => undefined);
            }}
            size="sm"
            variant="ghost"
          >
            Copy
          </Button>
        </div>
      ) : null}
    </div>
  );
};
