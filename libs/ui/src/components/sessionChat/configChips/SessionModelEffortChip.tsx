import type {
  NormalizedConfigOption,
  NormalizedSelectConfigOption,
} from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { ModelPickerPrefs } from '@lib/orchestration/harness/modelPickerPrefs';
import type { ConfigValueDiff } from '@lib/orchestration/harness/sessionConfiguration';
import { useState } from 'react';
import type { FC } from 'react';

import { Popover, PopoverContent, PopoverTrigger } from '#ui/popover';
import { Separator } from '#ui/separator';

import { ComposerChromeChip } from './ComposerChromeChip.tsx';
import { pickerViewModel } from './modelPickerList.ts';
import type { ModelRow } from './modelPickerList.ts';
import { ModelPickerList } from './ModelPickerList.tsx';
import { AbsentOptionRowView, OptionRow, UltracodeOptionRow } from './OptionRows.tsx';
import { modelListMaxHeight } from './pickerLayout.ts';
import { ReasoningList } from './ReasoningList.tsx';
import { configOptionChoiceLabel } from './sessionConfigOptionSelectViews.ts';
import { ultracodeToggleDiffs } from './ultracode.ts';

export const SessionModelEffortChip: FC<{
  /** Mount with the popover open (stories). */
  readonly defaultOpen?: boolean;
  readonly disabled?: boolean;
  readonly effort?: NormalizedSelectConfigOption;
  readonly launchTarget?: AgentLaunchTarget;
  readonly model: NormalizedSelectConfigOption;
  readonly onChange: (diff: ConfigValueDiff) => void;
  /** Every Config option besides mode / model / effort: rows of the Options section. */
  readonly options?: readonly NormalizedConfigOption[];
  readonly prefs: ModelPickerPrefs;
  readonly unavailableModelIds?: readonly string[];
}> = ({
  defaultOpen = false,
  disabled = false,
  effort,
  launchTarget,
  model,
  onChange,
  options = [],
  prefs,
  unavailableModelIds = [],
}) => {
  const [hover, setHover] = useState<ModelRow | undefined>();

  const { optionRows, paneHeight, rows, suffix, ultracode } = pickerViewModel(launchTarget, {
    effort,
    model,
    options,
    prefs,
    unavailableModelIds,
  });
  const described = hover ??
    rows.find(row => row.id === model.currentValue) ?? { description: undefined, label: model.currentValue };

  const pickModel = (row: ModelRow) => {
    onChange({ configId: model.id, type: 'select', value: row.id });
  };

  const toggleUltracode = (on: boolean) => {
    for (const diff of ultracodeToggleDiffs(options, on)) {
      onChange(diff);
    }
  };

  return (
    <Popover
      defaultOpen={defaultOpen}
      onOpenChange={open => {
        if (!open) setHover(undefined);
      }}
    >
      <PopoverTrigger disabled={disabled} render={<ComposerChromeChip />}>
        <span className="text-foreground">{configOptionChoiceLabel(model)}</span>
        {suffix.length > 0 ? <span>· {suffix.join(' · ')}</span> : null}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-[calc(100vh-2rem)] w-170 max-w-[calc(100vw-2rem)] gap-0 overflow-y-auto p-0"
        side="top"
      >
        <div className="flex flex-wrap">
          <div className="min-w-37 flex-[1_1_240px]">
            <ModelPickerList
              currentId={model.currentValue}
              maxHeight={modelListMaxHeight(paneHeight)}
              onHover={setHover}
              onPick={pickModel}
              rows={rows}
              searchPlaceholder="Search models…"
            />
          </div>
          <Separator className="hidden sm:block" orientation="vertical" />
          <div className="flex-[1_1_240px] sm:max-w-75" style={{ minHeight: paneHeight }}>
            {effort === undefined ? null : <ReasoningList effort={effort} onChange={onChange} />}
            <div className="px-4 pt-2.5 text-xs text-muted-foreground">Options</div>
            <div className="p-1" role="group" aria-label="Options">
              {ultracode === undefined ? null : (
                <UltracodeOptionRow disabled={disabled} onToggle={toggleUltracode} row={ultracode} />
              )}
              {optionRows.map(row =>
                row.kind === 'absent' ? (
                  <AbsentOptionRowView key={row.label} row={row} />
                ) : (
                  <OptionRow
                    disabled={disabled}
                    key={row.option.id}
                    launchTarget={launchTarget}
                    onChange={onChange}
                    option={row.option}
                  />
                ),
              )}
            </div>
          </div>
        </div>
        <Separator />
        <div className="min-h-14 px-4 py-2 text-xs">
          <div className="font-semibold">{described.label}</div>
          <div className="text-muted-foreground">{described.description}</div>
        </div>
      </PopoverContent>
    </Popover>
  );
};
