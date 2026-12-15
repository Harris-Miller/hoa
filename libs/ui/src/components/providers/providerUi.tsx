/** Shared presentation for Settings > Providers and the startup modal: status dot, command snippet, copy, actions. */
import { RegistryContext, useAtomSet, useAtomValue } from '@effect/atom-react';
import { OpenUrl } from '@lib/context-services';
import { PROVIDER_RUNTIME_DIRNAME, providerDisplayPath } from '@lib/hoa-home';
import { Effect } from 'effect';
import { Copy } from 'lucide-react';
import { useCallback, useContext, useEffect, useState } from 'react';
import type { FC, ReactElement, ReactNode } from 'react';

import { Alert, AlertAction, AlertDescription } from '#ui/shadcn/alert';
import { Button } from '#ui/shadcn/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/shadcn/dialog';
import { Spinner } from '#ui/shadcn/spinner';
import { Switch } from '#ui/shadcn/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/shadcn/tooltip';

import {
  checkLatestAtomFn,
  downloadAtomFn,
  installAtomFn,
  providerViewsAtom,
  recheckAtomFn,
  refreshProviderAtomFn,
  removeAtomFn,
  setProviderEnabledAtomFn,
  signInAntigravityAtomFn,
} from '../../atoms/boundHarnessAtoms.ts';
import type { AgentLaunchTarget } from '../../host/agentLaunchTarget.ts';
import { overallStatus, PROVIDER_META, STATUS_META } from '../../host/providerView.ts';
import type { ProviderView, StatusTone } from '../../host/providerView.ts';
import { writeTextToClipboard } from '../../host/writeTextToClipboard.ts';
import { hostRunPromise } from '../../hostRuntime.ts';

/** Tone to text color, through the shadcn theme bridge (it has no success, warning or info tokens). */
export const toneTextClass = (tone: StatusTone): string => {
  switch (tone) {
    case 'error':
      return 'text-destructive';
    case 'info':
      return 'text-primary';
    case 'neutral':
      return 'text-muted-foreground';
    case 'success':
      return 'text-foreground';
    case 'warning':
      return 'text-destructive/70';
  }
};

const toneDotClass = (tone: StatusTone): string => {
  switch (tone) {
    case 'error':
      return 'bg-destructive';
    case 'info':
      return 'bg-primary/60';
    case 'neutral':
      return 'bg-muted-foreground/50';
    case 'success':
      return 'bg-primary';
    case 'warning':
      return 'bg-destructive/60';
  }
};

export const StatusDot: FC<{ readonly provider: ProviderView; readonly size?: number }> = ({ provider, size = 8 }) => {
  const { label, tone } = STATUS_META[overallStatus(provider)];
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        className={`shrink-0 rounded-full ${toneDotClass(tone)}`}
        render={<span role="img" />}
        style={{ height: size, width: size }}
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
};

export const openExternal = (url: string): void => {
  hostRunPromise(
    Effect.gen(function* () {
      const openUrl = yield* OpenUrl;
      yield* openUrl.open(url);
    }),
  ).catch(() => undefined);
};

export const CommandSnippet: FC<{ readonly command: string; readonly label?: string }> = ({ command, label }) => (
  <div className="flex items-center gap-2 rounded-md bg-muted py-1 pr-1 pl-3">
    {label === undefined ? null : <span className="min-w-24 shrink-0 text-xs text-muted-foreground">{label}</span>}
    <code className="flex-1 font-mono text-xs [overflow-wrap:anywhere]">{command}</code>
    <Button
      aria-label="Copy command"
      onClick={() => {
        hostRunPromise(writeTextToClipboard(command)).catch(() => undefined);
      }}
      size="icon-sm"
      variant="ghost"
    >
      <Copy />
    </Button>
  </div>
);

/** "How to fix" body for whatever currently blocks the provider. Empty when ready. */
export const ProviderHelp = ({
  dense,
  provider,
}: {
  readonly dense?: boolean;
  readonly provider: ProviderView;
}): ReactElement | null => {
  const status = overallStatus(provider);
  const meta = PROVIDER_META[provider.id];
  const gap = dense === true ? 'gap-1.5' : 'gap-2';

  switch (status) {
    case 'cli-missing':
      return (
        <div className={`flex flex-col ${gap}`}>
          <p className="text-sm text-muted-foreground">
            <code className="font-mono">{meta.cliName}</code> was not found on your PATH. Install it, then Recheck.
          </p>
          {meta.cliInstall.map(hint => (
            <CommandSnippet command={hint.command} key={hint.label} label={hint.label} />
          ))}
        </div>
      );
    case 'download-failed': {
      if (provider.runtime?.job._tag !== 'Failed') {
        return null;
      }
      const { detail, message } = provider.runtime.job;
      return (
        <Alert variant="destructive">
          <AlertDescription className="text-destructive/90">
            {message}
            <pre className="mt-1 font-mono text-xs whitespace-pre-wrap">{detail}</pre>
          </AlertDescription>
          <AlertAction>
            <Button
              aria-label="Copy error"
              onClick={() => {
                hostRunPromise(writeTextToClipboard(detail)).catch(() => undefined);
              }}
              size="icon-sm"
              variant="ghost"
            >
              <Copy />
            </Button>
          </AlertAction>
        </Alert>
      );
    }
    case 'error':
      return (
        <Alert variant="destructive">
          <AlertDescription className="text-destructive/90">{provider.harnessError}</AlertDescription>
        </Alert>
      );
    case 'not-signed-in':
    case 'signing-in':
      if (meta.signIn._tag === 'InApp') {
        return (
          <p className="text-sm text-muted-foreground">
            {status === 'signing-in'
              ? 'Waiting for Google sign-in. A browser window should have opened.'
              : meta.signIn.hint}
          </p>
        );
      }
      return (
        <div className={`flex flex-col ${gap}`}>
          <p className="text-sm text-muted-foreground">{meta.signIn.hint} Then Recheck.</p>
          <CommandSnippet command={meta.signIn.command} />
        </div>
      );
    case 'needs-runtime':
      return (
        <p className="text-sm text-muted-foreground">
          {meta.runtime?._tag === 'npm'
            ? `Downloads ${meta.runtime.package} (latest) with npm into ${providerDisplayPath(provider.id, PROVIDER_RUNTIME_DIRNAME)}/.`
            : `Downloads agy_acp_server (latest from the ACP registry, sha256-verified) into ${providerDisplayPath(provider.id, PROVIDER_RUNTIME_DIRNAME)}/.`}
        </p>
      );
    case 'checking':
    case 'disabled':
    case 'downloading':
    case 'ready':
    case 'switching':
      return null;
  }
};

// --- Actions with the destructive-action warning ------------------------------------------

export type ProviderAction =
  | { readonly kind: 'checkLatest' | 'download' | 'enable' }
  | { readonly kind: 'disable' | 'install' | 'recheck' | 'remove' | 'signIn' };

const DISRUPTIVE: ReadonlySet<ProviderAction['kind']> = new Set(['disable', 'install', 'recheck', 'remove', 'signIn']);

const ACTION_LABEL: Readonly<Record<ProviderAction['kind'], string>> = {
  checkLatest: 'Check for latest',
  disable: 'Disable',
  download: 'Download',
  enable: 'Enable',
  install: 'Install',
  recheck: 'Recheck',
  remove: 'Remove',
  signIn: 'Sign in',
};

type Pending = { readonly action: ProviderAction; readonly launchTarget: AgentLaunchTarget; readonly sessions: number };

/**
 * Wires provider actions to atoms. Disable, Remove, Install, Recheck and Sign in close this instance's live sessions
 * for that provider, so they ask first (Cancel / Continue) when there are any. Download and Check for latest never do.
 * Render `dialog` once next to the controls.
 */
export const useProviderControls = () => {
  const providers = useAtomValue(providerViewsAtom);
  const [pending, setPending] = useState<Pending | undefined>(undefined);
  const refresh = useAtomSet(refreshProviderAtomFn, { mode: 'promise' });
  const registry = useContext(RegistryContext);
  const signIn = useAtomSet(signInAntigravityAtomFn, { mode: 'promise' });

  useEffect(() => {
    refresh(undefined).catch(() => undefined);
  }, [refresh]);

  const perform = useCallback(
    (action: ProviderAction, launchTarget: AgentLaunchTarget) => {
      // Per-provider fn atoms: results surface through provider state, so fire and forget.
      switch (action.kind) {
        case 'checkLatest':
          registry.set(checkLatestAtomFn(launchTarget), launchTarget);
          return;
        case 'disable':
          registry.set(setProviderEnabledAtomFn(launchTarget), { enabled: false, launchTarget });
          return;
        case 'download':
          registry.set(downloadAtomFn(launchTarget), launchTarget);
          return;
        case 'enable':
          registry.set(setProviderEnabledAtomFn(launchTarget), { enabled: true, launchTarget });
          return;
        case 'install':
          registry.set(installAtomFn(launchTarget), launchTarget);
          return;
        case 'recheck':
          registry.set(recheckAtomFn(launchTarget), launchTarget);
          return;
        case 'remove':
          registry.set(removeAtomFn(launchTarget), launchTarget);
          return;
        case 'signIn':
          signIn(undefined).catch(() => undefined);
      }
    },
    [registry, signIn],
  );

  const request = useCallback(
    (action: ProviderAction, launchTarget: AgentLaunchTarget) => {
      const sessions = providers.find(provider => provider.id === launchTarget)?.liveSessions ?? 0;
      if (DISRUPTIVE.has(action.kind) && sessions > 0) {
        setPending({ action, launchTarget, sessions });
        return;
      }
      perform(action, launchTarget);
    },
    [perform, providers],
  );

  const dialog: ReactNode = (
    <Dialog
      onOpenChange={open => {
        if (!open) {
          setPending(undefined);
        }
      }}
      open={pending !== undefined}
    >
      {pending === undefined ? null : (
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {ACTION_LABEL[pending.action.kind]} {PROVIDER_META[pending.launchTarget].label}?
            </DialogTitle>
            <DialogDescription>
              This will close {pending.sessions} open {pending.sessions === 1 ? 'session' : 'sessions'} in this window.
              Sessions are not reopened automatically; your history stays.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => {
                setPending(undefined);
              }}
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                perform(pending.action, pending.launchTarget);
                setPending(undefined);
              }}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );

  return { dialog, providers, request };
};

export type ProviderRequest = ReturnType<typeof useProviderControls>['request'];

export const ProviderEnabledSwitch: FC<{
  readonly provider: ProviderView;
  readonly request: ProviderRequest;
}> = ({ provider, request }) => (
  <Switch
    aria-label={`Enable ${PROVIDER_META[provider.id].label}`}
    checked={provider.enabled}
    onCheckedChange={checked => {
      request({ kind: checked ? 'enable' : 'disable' }, provider.id);
    }}
    onClick={event => {
      event.stopPropagation();
    }}
  />
);

/** The one button that moves a provider forward from its current status (or `null` when nothing to do). */
export const ProviderPrimaryAction: FC<{
  readonly provider: ProviderView;
  readonly request: ProviderRequest;
  readonly size?: 'default' | 'sm';
}> = ({ provider, request, size = 'sm' }) => {
  const meta = PROVIDER_META[provider.id];
  const act = (kind: 'download' | 'recheck' | 'signIn') => () => {
    request({ kind }, provider.id);
  };
  switch (overallStatus(provider)) {
    case 'needs-runtime':
      return (
        <Button onClick={act('download')} size={size}>
          Download
        </Button>
      );
    case 'download-failed':
      return (
        <Button onClick={act('download')} size={size} variant="destructive">
          Retry
        </Button>
      );
    case 'not-signed-in':
      return meta.signIn._tag === 'InApp' ? (
        <Button onClick={act('signIn')} size={size}>
          Sign in
        </Button>
      ) : (
        <Button onClick={act('recheck')} size={size} variant="outline">
          Recheck
        </Button>
      );
    case 'cli-missing':
    case 'error':
      return (
        <Button onClick={act('recheck')} size={size} variant="outline">
          Recheck
        </Button>
      );
    case 'downloading':
    case 'switching':
    case 'checking':
    case 'signing-in':
      return <Spinner />;
    case 'disabled':
    case 'ready':
      return null;
  }
};
