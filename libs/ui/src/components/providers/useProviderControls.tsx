import { RegistryContext, useAtomSet, useAtomValue } from '@effect/atom-react';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { PROVIDER_META } from '@lib/orchestration/harness/providerView';
import { useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '#ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';

import {
  checkLatestAtomFn,
  downloadAtomFn,
  installAtomFn,
  providerViewsAtom,
  recheckAtomFn,
  refreshProviderAtomFn,
  removeAtomFn,
  setProviderEnabledAtomFn,
} from '../../atoms/boundHarnessAtoms.ts';

export type ProviderAction =
  | { readonly kind: 'checkLatest' | 'download' | 'enable' }
  | { readonly kind: 'disable' | 'install' | 'recheck' | 'remove' };

const DISRUPTIVE: ReadonlySet<ProviderAction['kind']> = new Set(['disable', 'install', 'recheck', 'remove']);

const ACTION_LABEL: Readonly<Record<ProviderAction['kind'], string>> = {
  checkLatest: 'Check for latest',
  disable: 'Disable',
  download: 'Download',
  enable: 'Enable',
  install: 'Install',
  recheck: 'Recheck',
  remove: 'Remove',
};

type Pending = { readonly action: ProviderAction; readonly launchTarget: AgentLaunchTarget; readonly sessions: number };

/**
 * Wires provider actions to atoms. Disable, Remove, Install and Recheck close this instance's live sessions
 * for that provider, so they ask first (Cancel / Continue) when there are any. Download and Check for latest never do.
 * Render `dialog` once next to the controls. `confirming` is true while it is open (it is a separate portal, so a
 * parent modal must not enforce focus meanwhile).
 */
export const useProviderControls = () => {
  const providers = useAtomValue(providerViewsAtom);
  const [pending, setPending] = useState<Pending | undefined>(undefined);
  const refresh = useAtomSet(refreshProviderAtomFn, { mode: 'promise' });
  const registry = useContext(RegistryContext);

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
      }
    },
    [registry],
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
