import type { NormalizedConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { ConfigValueDiff } from '@lib/orchestration/harness/sessionConfiguration';
import type { FC } from 'react';

import { Label } from '#ui/label';
import { Switch } from '#ui/switch';

import { SessionConfigOptionSelect } from './SessionConfigOptionSelect.tsx';

export const SessionConfigOptionControl: FC<{
  readonly disabled: boolean;
  readonly onChange: (diff: ConfigValueDiff) => void;
  readonly option: NormalizedConfigOption;
  readonly unavailableModelIds?: readonly string[];
}> = ({ disabled, onChange, option, unavailableModelIds }) => {
  if (option.type === 'boolean') {
    return (
      <Label className="gap-2 px-2 text-xs font-normal" title={option.description}>
        <Switch
          checked={option.currentValue === true}
          disabled={disabled}
          onCheckedChange={value => {
            onChange({ configId: option.id, type: 'boolean', value });
          }}
          size="sm"
        />
        {option.name}
      </Label>
    );
  }
  if (option.choices.length === 0) {
    return null;
  }
  return (
    <SessionConfigOptionSelect
      disabled={disabled}
      onChange={(configId, value) => {
        onChange({ configId, type: 'select', value });
      }}
      option={option}
      unavailableModelIds={unavailableModelIds}
    />
  );
};
