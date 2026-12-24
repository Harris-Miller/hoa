import type { NormalizedSelectConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { ConfigValueDiff } from '@lib/orchestration/harness/sessionConfiguration';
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

/** Chip bound to Config option `mode` (UI label may say Access). */
export const SessionAccessChip: FC<{
  readonly disabled?: boolean;
  readonly onChange: (diff: ConfigValueDiff) => void;
  readonly option: NormalizedSelectConfigOption;
}> = ({ disabled = false, onChange, option }) => {
  const views = selectChoiceViews(option);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={<ComposerChromeChip />}>
        {configOptionChoiceLabel(option)}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-37" side="top">
        <DropdownMenuRadioGroup
          onValueChange={value => {
            onChange({ configId: option.id, type: 'select', value });
          }}
          value={option.currentValue}
        >
          {views.map(view => (
            <DropdownMenuRadioItem className="items-start" key={view.id} value={view.id}>
              <ChoiceItemText
                description={view.description}
                label={view.label}
                selected={option.currentValue === view.id}
              />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
