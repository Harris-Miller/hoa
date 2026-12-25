import { useAtomValue } from '@effect/atom-react';
import type { NormalizedCapability, NormalizedInitializeState } from '@lib/orchestration/harness/acpSessionBootstrap';
import { normalizeInitialize } from '@lib/orchestration/harness/acpSessionBootstrap';
import { cn } from 'cn';
import type { FC } from 'react';

import { Badge } from '#ui/badge';
import { Separator } from '#ui/separator';

import { allInitializeResultsAtom, allLaunchTargetPhasesAtom } from '../../atoms/backendState.atoms.ts';
import { ProviderPhaseStatus } from '../ProviderPhaseStatus.tsx';
import { Caption, Section, SectionCard } from './SessionStateView.tsx';

const capabilityGroupLabel = (path: string): string => {
  const [group] = path.split('.');
  switch (group) {
    case 'auth':
      return 'Auth';
    case 'mcpCapabilities':
      return 'MCP';
    case 'promptCapabilities':
      return 'Prompt';
    case 'sessionCapabilities':
      return 'Session';
    default:
      return 'General';
  }
};

const groupCapabilities = (
  capabilities: readonly NormalizedCapability[],
): readonly { readonly group: string; readonly items: readonly NormalizedCapability[] }[] => {
  const groups = new Map<string, NormalizedCapability[]>();

  for (const capability of capabilities) {
    const group = capabilityGroupLabel(capability.path);
    const existing = groups.get(group) ?? [];
    existing.push(capability);
    groups.set(group, existing);
  }

  return [...groups.entries()].map(([group, items]) => ({ group, items }));
};

const capabilityLabel = (path: string): string => path.split('.').at(-1) ?? path;

const ProviderStateSection: FC<{ readonly initialize: NormalizedInitializeState }> = ({ initialize }) => {
  const capabilityGroups = groupCapabilities(initialize.capabilities);

  return (
    <div className="flex flex-col gap-4">
      <Section title="Agent">
        <div className="flex flex-col gap-3">
          {initialize.agentInfo !== undefined ? (
            <SectionCard>
              <div className="flex flex-col gap-1">
                <span className="font-semibold">{initialize.agentInfo.title ?? initialize.agentInfo.name}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {initialize.agentInfo.name} · v{initialize.agentInfo.version}
                </span>
              </div>
            </SectionCard>
          ) : null}

          {initialize.authMethods.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <Caption>Auth methods</Caption>
              <div className="flex flex-wrap gap-1">
                {initialize.authMethods.map(method => (
                  <Badge key={method.id} variant="outline">
                    {method.name ?? method.id}
                  </Badge>
                ))}
              </div>
            </div>
          ) : null}

          {initialize.metaExtensions.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <Caption>Extensions</Caption>
              {initialize.metaExtensions.map(extension => (
                <div key={extension.key}>
                  <div className="text-sm font-semibold">{extension.key}</div>
                  <div className="text-sm text-muted-foreground">{extension.summary}</div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </Section>

      <Separator />

      <Section title="Capabilities">
        {capabilityGroups.length === 0 ? (
          <p className="text-sm text-muted-foreground">None reported</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {capabilityGroups.map(group => (
              <div className="flex flex-col gap-1.5" key={group.group}>
                <Caption>{group.group}</Caption>
                <div className="flex flex-wrap gap-1">
                  {group.items.map(capability => (
                    <Badge
                      className={cn(capability.enabled && 'bg-success/15 text-success-foreground')}
                      key={capability.path}
                      title={capability.path}
                      variant="outline"
                    >
                      {capabilityLabel(capability.path)}
                    </Badge>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
};

/** Provider State body for the Developer panel tab: every provider, with its Settings → Providers status and initialize details once available. */
export const ProviderStateView: FC = () => {
  const phases = useAtomValue(allLaunchTargetPhasesAtom);
  const results = useAtomValue(allInitializeResultsAtom);

  return (
    <div className="flex flex-col gap-4">
      {phases.map((entry, index) => {
        const initialize = normalizeInitialize(
          results.find(result => result.launchTarget === entry.launchTarget)?.initializeResult,
        );
        return (
          <div className="flex flex-col gap-4" key={entry.launchTarget}>
            {index > 0 ? <Separator /> : null}
            <div className="flex flex-col gap-3">
              <ProviderPhaseStatus entry={entry} />
              {initialize === undefined ? null : <ProviderStateSection initialize={initialize} />}
            </div>
          </div>
        );
      })}
    </div>
  );
};
