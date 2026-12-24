import type { NormalizedSelectConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { ConfigValueDiff } from '@lib/orchestration/harness/sessionConfiguration';
import type { FC } from 'react';

import { Separator } from '#ui/separator';

import { PickerListbox, PickerOption } from './PickerListbox.tsx';

/** The Reasoning section of the right pane: one checked row per effort choice. */
export const ReasoningList: FC<{
  readonly effort: NormalizedSelectConfigOption;
  readonly onChange: (diff: ConfigValueDiff) => void;
}> = ({ effort, onChange }) => {
  const hasSelection = effort.choices.some(choice => choice.id === effort.currentValue);
  return (
    <>
      <div className="px-4 py-2.5 text-xs text-muted-foreground">Reasoning</div>
      <PickerListbox aria-label="Reasoning" className="p-1 pt-0">
        {effort.choices.map((choice, index) => (
          <PickerOption
            key={choice.id}
            label={choice.name}
            onSelect={() => {
              onChange({ configId: effort.id, type: 'select', value: choice.id });
            }}
            recommended={choice.id === effort.recommendedValue}
            selected={effort.currentValue === choice.id}
            tabbable={!hasSelection && index === 0}
          />
        ))}
      </PickerListbox>
      <Separator />
    </>
  );
};
