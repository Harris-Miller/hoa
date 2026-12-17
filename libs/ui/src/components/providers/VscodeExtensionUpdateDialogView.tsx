import type { FC, ReactNode } from 'react';

import { Alert } from '#ui/alert';
import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

export type ExtensionUpdateStatus =
  | { readonly _tag: 'Done' | 'Idle' | 'Running' }
  | { readonly _tag: 'Failed'; readonly manualSteps: ReactNode; readonly message: string };

/** Presentational launch-time offer to install the bundled VS Code extension. While `Running` it cannot be dismissed. */
export const VscodeExtensionUpdateDialogView: FC<{
  readonly comparison: string;
  readonly onClose: () => void;
  readonly onInstall: () => void;
  readonly onSkip: () => void;
  readonly reloadNote: string;
  readonly status: ExtensionUpdateStatus;
  readonly version: string;
}> = ({ comparison, onClose, onInstall, onSkip, reloadNote, status, version }) => {
  const running = status._tag === 'Running';
  return (
    <Dialog
      onOpenChange={next => {
        if (!next && !running) onClose();
      }}
      open
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Install the bundled VS Code extension?</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm">
          <p>
            HOA v{version} bundles VS Code extension v{version}
            {comparison}.
          </p>
          {status._tag === 'Done' ? (
            <Alert variant="success">
              Installed v{version}. {reloadNote}
            </Alert>
          ) : null}
          {status._tag === 'Failed' ? (
            <>
              <Alert className="whitespace-pre-wrap" variant="destructive">
                {status.message}
              </Alert>
              {status.manualSteps}
            </>
          ) : null}
        </div>
        <DialogFooter>
          {status._tag === 'Done' ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              <Button disabled={running} onClick={onSkip} variant="ghost">
                Skip this version
              </Button>
              <Button disabled={running} onClick={onClose} variant="ghost">
                Not now
              </Button>
              <Button disabled={running} onClick={onInstall}>
                Install
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
