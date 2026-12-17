import type { FC } from 'react';

import { Alert, AlertDescription } from '#ui/alert';
import { Button } from '#ui/button';

/** Content of the persistent tracked-conflict toast: the message plus the two resolution actions. */
export const TrackedConflictToastView: FC<{
  readonly failed: boolean;
  readonly message: string;
  readonly onKeepTheirs: () => void;
  readonly onRetry: () => void;
  readonly retrying: boolean;
}> = ({ failed, message, onKeepTheirs, onRetry, retrying }) => (
  <Alert className="w-sm shadow-lg" variant={failed ? 'destructive' : 'warning'}>
    <AlertDescription className="text-foreground">{message}</AlertDescription>
    <div className="mt-2 flex gap-2">
      <Button disabled={retrying} onClick={onRetry} size="sm" variant="outline">
        Retry mine
      </Button>
      <Button disabled={retrying} onClick={onKeepTheirs} size="sm" variant="outline">
        Keep theirs
      </Button>
    </div>
  </Alert>
);
