import { cn } from 'cn';
/** Rail item: icon, name + active version, status headline. Pure presentation. */
import type { FC } from 'react';

import { agentLaunchTargetLabel } from '../../host/agentLaunchTarget.ts';
import {
  activeVersionLabel,
  overallStatus,
  PROVIDER_META,
  STATUS_META,
  statusHeadline,
} from '../../host/providerView.ts';
import type { ProviderView } from '../../host/providerView.ts';
import { AgentLaunchTargetIcon } from '../AgentLaunchTargetIcon.tsx';
import { Mono, toneTextClass } from './providerPresentation.tsx';

export const ProviderItem: FC<{ readonly provider: ProviderView }> = ({ provider }) => {
  const { tone } = STATUS_META[overallStatus(provider)];
  const version = activeVersionLabel(provider);
  return (
    <div className={cn('flex min-w-0 items-start gap-3', !provider.enabled && 'opacity-55')}>
      <div className="pt-0.5">
        <AgentLaunchTargetIcon launchTarget={provider.id} size={20} />
      </div>
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-sm font-semibold">
            {provider.id === 'antigravity-acp' ? agentLaunchTargetLabel(provider.id) : PROVIDER_META[provider.id].label}
          </span>
          {version === undefined ? null : <Mono>{version}</Mono>}
        </div>
        <div
          className={cn(
            'text-xs',
            tone === 'success' || tone === 'neutral' ? 'text-muted-foreground' : toneTextClass(tone),
          )}
        >
          {statusHeadline(provider)}
        </div>
      </div>
    </div>
  );
};
