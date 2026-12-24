import { agentLaunchTargetLabel } from '@lib/orchestration/harness/agentLaunchTarget';
import {
  activeVersionLabel,
  overallStatus,
  STATUS_META,
  statusHeadline,
} from '@lib/orchestration/harness/providerView';
import type { ProviderView } from '@lib/orchestration/harness/providerView';
import { cn } from 'cn';
/** Rail item: icon, name + active version, status headline. Pure presentation. */
import type { FC } from 'react';

import { AgentLaunchTargetIcon } from '../AgentLaunchTargetIcon.tsx';
import { Mono } from './providerPresentation.tsx';
import { toneTextClass } from './toneTextClass.ts';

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
          <span className="truncate text-sm font-semibold">{agentLaunchTargetLabel(provider.id)}</span>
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
