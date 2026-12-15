/** Provider actions wired to atoms for Settings > Providers and the startup modal. */
import { RegistryContext, useAtomSet, useAtomValue } from '@effect/atom-react';
import { OpenUrl } from '@lib/context-services';
import { Effect } from 'effect';
import { useCallback, useContext, useEffect, useState } from 'react';
import type { FC, ReactNode } from 'react';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';
import { Spinner } from '#ui/spinner';
import { Switch } from '#ui/switch';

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
import { overallStatus, PROVIDER_META, statusHeadline } from '../../host/providerView.ts';
import type { ProviderView } from '../../host/providerView.ts';
import { hostRunPromise } from '../../hostRuntime.ts';

export const openExternal = (url: string): void => {
  hostRunPromise(
    Effect.gen(function* () {
      const openUrl = yield* OpenUrl;
      yield* openUrl.open(url);
    }),
  ).catch(() => undefined);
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
 * Render `dialog` once next to the controls. `confirming` is true while it is open (it is a separate portal, so a
 * parent MUI modal must not enforce focus meanwhile).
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

  return { confirming: pending !== undefined, dialog, providers, request };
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
      return <Spinner aria-label={statusHeadline(provider)} />;
    case 'disabled':
    case 'ready':
      return null;
  }
};
