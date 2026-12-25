import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { agentLaunchTargetLabel } from '@lib/orchestration/harness/agentLaunchTarget';
import { Check } from 'lucide-react';
import type { FC } from 'react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '#ui/dropdown-menu';

import { AgentLaunchTargetIcon } from '../../AgentLaunchTargetIcon.tsx';
import { ComposerChromeChip } from './ComposerChromeChip.tsx';

/** Agent launch target chip — Menu when editable (Virtual / handoff); inert Chip otherwise. */
export type SessionAgentChipProps = {
  readonly disabled: boolean;
  readonly interactive: boolean;
  readonly onChange: (launchTarget: AgentLaunchTarget) => void;
  /** Rows not listed here render disabled with their reason. */
  readonly usableLaunchTargets: readonly AgentLaunchTarget[];
  readonly selectableLaunchTargets: readonly AgentLaunchTarget[];
  readonly unavailableReasons?: Readonly<Partial<Record<AgentLaunchTarget, string>>>;
  readonly value: AgentLaunchTarget | undefined;
};

export const SessionAgentChip: FC<SessionAgentChipProps> = ({
  disabled,
  interactive,
  onChange,
  usableLaunchTargets,
  selectableLaunchTargets,
  unavailableReasons,
  value,
}) => {
  const label = value === undefined ? 'Agent' : agentLaunchTargetLabel(value);
  const content = (
    <>
      {value !== undefined ? <AgentLaunchTargetIcon launchTarget={value} size={14} /> : null}
      <span className="font-semibold text-foreground">{label}</span>
    </>
  );

  if (!interactive) {
    return (
      <ComposerChromeChip disabled={disabled} interactive={false}>
        {content}
      </ComposerChromeChip>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={<ComposerChromeChip />}>
        {content}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top">
        <DropdownMenuRadioGroup
          onValueChange={launchTarget => {
            onChange(launchTarget);
          }}
          value={value}
        >
          {selectableLaunchTargets.map(launchTarget => (
            <DropdownMenuRadioItem
              className="gap-2"
              disabled={!usableLaunchTargets.includes(launchTarget)}
              key={launchTarget}
              value={launchTarget}
            >
              <AgentLaunchTargetIcon launchTarget={launchTarget} />
              <span className="flex flex-1 flex-col">
                <span>{agentLaunchTargetLabel(launchTarget)}</span>
                {unavailableReasons?.[launchTarget] === undefined ? null : (
                  <span className="text-muted-foreground">{unavailableReasons[launchTarget]}</span>
                )}
              </span>
              {value === launchTarget ? <Check aria-hidden className="shrink-0" /> : null}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
