/** Pieces shared by the bootstrap gates: the progress row and the error + Retry block. */
import type { FC } from 'react';

import { Alert } from '#ui/alert';
import { Button } from '#ui/button';
import { Spinner } from '#ui/spinner';

export const GateProgress: FC<{ readonly label: string }> = ({ label }) => (
  <div className="flex items-center gap-2 p-4 text-sm">
    <Spinner aria-label={label} />
    <span>{label}</span>
  </div>
);

export const GateRetry: FC<{ readonly message: string; readonly onRetry: () => void }> = ({ message, onRetry }) => (
  <div className="flex flex-col gap-2 p-4">
    <Alert variant="destructive">{message}</Alert>
    <Button className="self-start" onClick={onRetry}>
      Retry
    </Button>
  </div>
);
