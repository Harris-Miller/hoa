import type { NormalizedSelectConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { FC } from 'react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '#ui/dropdown-menu';

import { ChoiceItemText } from './ChoiceItemText.tsx';
import { ComposerChromeChip } from './ComposerChromeChip.tsx';
import { configOptionChoiceLabel, selectChoiceViews } from './sessionConfigOptionSelectViews.ts';

/** Pill for a select Config option — current value only; Menu for choices. */
export const SessionConfigOptionSelect: FC<{
  readonly disabled: boolean;
  readonly onChange: (configId: string, value: string) => void;
  readonly option: NormalizedSelectConfigOption;
  readonly unavailableModelIds?: readonly string[];
}> = ({ disabled, onChange, option, unavailableModelIds }) => {
  const choices = selectChoiceViews(option, unavailableModelIds);

  if (choices.length === 0) {
    return null;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={<ComposerChromeChip />}>
        {configOptionChoiceLabel(option)}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-w-90" side="top">
        <DropdownMenuRadioGroup
          onValueChange={value => {
            onChange(option.id, value);
          }}
          value={option.currentValue}
        >
          {choices.map(choice => (
            <DropdownMenuRadioItem className="items-start" disabled={choice.disabled} key={choice.id} value={choice.id}>
              <ChoiceItemText
                description={choice.description}
                label={choice.label}
                selected={option.currentValue === choice.id}
              />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
