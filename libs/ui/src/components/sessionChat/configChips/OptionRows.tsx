import type { NormalizedConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { ConfigValueDiff } from '@lib/orchestration/harness/sessionConfiguration';
import { useId } from 'react';
import type { FC, ReactNode } from 'react';

import { Label } from '#ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#ui/select';
import { Switch } from '#ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

import type { ultracodeRow } from './ultracode.ts';
import {
  fastSwitchValue,
  isFastOn,
  isFastSwitch,
  isPlanOn,
  isPlanSwitch,
  NOT_AVAILABLE_FOR_MODEL,
  optionRowLabel,
  planToggleDiff,
} from './wellKnownConfigOption.ts';
import type { AbsentOptionRow } from './wellKnownConfigOption.ts';

const ROW_CLASS = 'flex min-h-7 items-center justify-between gap-4 rounded-md px-2 py-1 text-xs';

const Row: FC<{
  readonly children: ReactNode;
  readonly id: string;
  readonly label: string;
  readonly title?: string;
}> = ({ children, id, label, title }) => (
  <div className={ROW_CLASS} title={title}>
    <Label className="text-xs font-normal" htmlFor={id}>
      {label}
    </Label>
    {children}
  </div>
);

const SwitchRow: FC<{
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly label: string;
  readonly onChange: (on: boolean) => void;
  readonly title?: string;
}> = ({ checked, disabled, label, onChange, title }) => {
  const id = useId();
  return (
    <Row id={id} label={label} title={title}>
      <Switch id={id} aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} size="sm" />
    </Row>
  );
};

/** A disabled row cannot take focus, so the row (not the disabled control) is the tooltip's trigger and is made a tab stop so keyboard users can read the reason. */
const ReasonTooltip: FC<{ readonly children: ReactNode; readonly reason: string }> = ({ children, reason }) =>
  reason === '' ? (
    children
  ) : (
    <Tooltip>
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- tab stop so keyboard users can read the tooltip reason */}
      <TooltipTrigger render={<div tabIndex={0} />}>{children}</TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  );

/** Claude Ultracode: always the first row, disabled with the reason as a tooltip. */
export const UltracodeOptionRow: FC<{
  readonly disabled: boolean;
  readonly onToggle: (on: boolean) => void;
  readonly row: NonNullable<ReturnType<typeof ultracodeRow>>;
}> = ({ disabled, onToggle, row }) => (
  <ReasonTooltip reason={row.disabledReason ?? ''}>
    <SwitchRow
      checked={row.on}
      disabled={disabled || row.disabledReason !== undefined}
      label={row.label}
      onChange={onToggle}
    />
  </ReasonTooltip>
);

/** One Config option as a label + control row: the Plan switch is bespoke (a dropdown if it ever has more than default|plan), others get the generic control for their `type`. */
export const OptionRow: FC<{
  readonly disabled: boolean;
  readonly launchTarget: AgentLaunchTarget | undefined;
  readonly onChange: (diff: ConfigValueDiff) => void;
  readonly option: NormalizedConfigOption;
}> = ({ disabled, launchTarget, onChange, option }) => {
  const id = useId();
  const label = optionRowLabel(launchTarget, option);

  if (option.type === 'select' && isFastSwitch(launchTarget, option)) {
    return (
      <SwitchRow
        checked={isFastOn(launchTarget, option)}
        disabled={disabled || option.choices.length < 2}
        label="Fast mode"
        onChange={on => {
          onChange({ configId: option.id, type: 'select', value: fastSwitchValue(on) });
        }}
        title={option.description}
      />
    );
  }

  if (option.type === 'boolean') {
    return (
      <SwitchRow
        checked={option.currentValue === true}
        disabled={disabled}
        label={label}
        onChange={on => {
          onChange({ configId: option.id, type: 'boolean', value: on });
        }}
        title={option.description}
      />
    );
  }
  if (isPlanSwitch(launchTarget, option)) {
    return (
      <SwitchRow
        checked={isPlanOn(option)}
        disabled={disabled}
        label={label}
        onChange={on => {
          onChange(planToggleDiff(option, on));
        }}
        title={option.description}
      />
    );
  }
  if (option.choices.length === 0) {
    return null;
  }
  return (
    <Row id={id} label={label} title={option.description}>
      <Select
        disabled={disabled}
        items={option.choices.map(choice => ({ label: choice.name, value: choice.id }))}
        onValueChange={value => {
          if (value !== null) onChange({ configId: option.id, type: 'select', value });
        }}
        value={option.currentValue ?? ''}
      >
        <SelectTrigger id={id} aria-label={label} className="min-w-30" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {option.choices.map(choice => (
            <SelectItem key={choice.id} value={choice.id}>
              {choice.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Row>
  );
};

/** A well-known option the session did not report for this model: off, disabled, with the reason as a tooltip. */
export const AbsentOptionRowView: FC<{ readonly row: AbsentOptionRow }> = ({ row }) => (
  <ReasonTooltip reason={NOT_AVAILABLE_FOR_MODEL}>
    <SwitchRow checked={false} disabled label={row.label} onChange={() => undefined} />
  </ReasonTooltip>
);
