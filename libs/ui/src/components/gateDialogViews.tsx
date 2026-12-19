import type { FC } from 'react';

import { Alert } from '#ui/alert';
import { Button } from '#ui/button';
import { Spinner } from '#ui/spinner';

import { describeToolStatus, MIN_NODE_VERSION_LABEL } from '../host/nodePrerequisite.ts';
import type { NodePrerequisite } from '../host/nodePrerequisite.ts';
import { BlockingDialog } from './BlockingDialog.tsx';

export const NodeRequiredDialogView: FC<{
  readonly onDownload: () => void;
  readonly onRetry: () => void;
  readonly openError: string | undefined;
  readonly result: NodePrerequisite;
}> = ({ onDownload, onRetry, openError, result }) => (
  <BlockingDialog
    actions={
      <>
        <Button onClick={onDownload}>Download Node.js</Button>
        <Button onClick={onRetry} variant="outline">
          Retry
        </Button>
      </>
    }
    title="Node.js required"
  >
    <p>
      This application requires Node &gt;= {MIN_NODE_VERSION_LABEL} and npm to be installed. Install them, then retry.
    </p>
    <ul className="list-disc ps-5">
      <li>{describeToolStatus('node', result.node)}</li>
      <li>{describeToolStatus('npm', result.npm)}</li>
    </ul>
    {openError === undefined ? null : <Alert variant="destructive">{openError}</Alert>}
  </BlockingDialog>
);

export const HubUnavailableDialogView: FC<{ readonly onRetry: () => void; readonly reason: string }> = ({
  onRetry,
  reason,
}) => (
  <BlockingDialog actions={<Button onClick={onRetry}>Retry</Button>} title="HOA state unavailable">
    <p>
      HOA keeps your Projects, sessions, pins and Workstreams in a database owned by its hub, and the hub is not
      available, so HOA cannot continue.
    </p>
    <Alert variant="destructive">{reason}</Alert>
  </BlockingDialog>
);

export type FdDialogState = {
  readonly busyLabel: string | undefined;
  readonly errorMessage: string | undefined;
  readonly host: 'desktop' | 'vscode';
  readonly installCommands: readonly { readonly label: string }[];
  readonly isLinux: boolean;
  readonly linuxHintLines: readonly string[];
  readonly platform: string;
  readonly restart: boolean;
};

export const FdRequiredDialogView: FC<
  FdDialogState & {
    readonly onExit: () => void;
    readonly onInstall: (label: string) => void;
    readonly onRecheck: () => void;
  }
> = ({
  busyLabel,
  errorMessage,
  host,
  installCommands,
  isLinux,
  linuxHintLines,
  onExit,
  onInstall,
  onRecheck,
  platform,
  restart,
}) => {
  const busy = busyLabel !== undefined;
  return (
    <BlockingDialog
      actions={
        <>
          {!restart && !isLinux
            ? installCommands.map(install => (
                <Button
                  disabled={busy}
                  key={install.label}
                  onClick={() => {
                    onInstall(install.label);
                  }}
                >
                  {install.label}
                </Button>
              ))
            : null}
          {!restart && isLinux ? (
            <Button disabled={busy} onClick={onRecheck}>
              Re-check PATH
            </Button>
          ) : null}
          <Button disabled={busy} onClick={onExit} variant="outline">
            {host === 'vscode' ? 'Close sidebar' : 'Exit'}
          </Button>
        </>
      }
      title="fd required"
    >
      {restart ? (
        <Alert variant="info">
          {host === 'vscode'
            ? 'fd was installed. Fully quit and reopen VS Code to use it.'
            : 'fd was installed. Restart the application to use it.'}
        </Alert>
      ) : (
        <>
          <p>fd is a required dependency for this application. Would you like to install now?</p>
          <p className="text-muted-foreground">
            If fd is already installed, ensure its directory is on PATH, then restart and try again. Check with{' '}
            <code>{platform === 'win32' ? 'where.exe fd' : 'command -v fd'}</code> in a new terminal.
          </p>
        </>
      )}
      {errorMessage === undefined ? null : <Alert variant="destructive">{errorMessage}</Alert>}
      {busy ? (
        <div className="text-muted-foreground flex items-center gap-2">
          <Spinner />
          <span>Running {busyLabel}…</span>
        </div>
      ) : null}
      {isLinux ? (
        <ul className="list-disc ps-5 font-mono">
          {linuxHintLines.map(line => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </BlockingDialog>
  );
};
