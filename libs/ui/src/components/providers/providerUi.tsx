import { overallStatus, PROVIDER_META, statusHeadline } from '@lib/orchestration/harness/providerView';
import type { ProviderView } from '@lib/orchestration/harness/providerView';
/** Provider controls for Settings > Providers and the startup modal; actions come from `useProviderControls`. */
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Spinner } from '#ui/spinner';
import { Switch } from '#ui/switch';

import type { ProviderRequest } from './useProviderControls.tsx';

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
  const act = (kind: 'download' | 'recheck') => () => {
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
      return <Spinner aria-label={statusHeadline(provider)} />;
    case 'disabled':
    case 'ready':
      return null;
  }
};
