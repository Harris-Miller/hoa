import type { AvailableCommand } from '@lib/orchestration/harness/sessionUpdateReducer';
import type { FC } from 'react';

import { HighlightFzfChars } from '../../../HighlightFzfChars.tsx';
import { ComposerMenuRow, ComposerMenuShell } from './ComposerMenuShell.tsx';
import { EMPTY_FZF_POSITIONS } from './filterAvailableCommands.ts';
import type { AvailableCommandMatch } from './filterAvailableCommands.ts';

export type ComposerCommandMenuProps = {
  readonly focusedIndex: number;
  readonly listboxId: string;
  readonly matches: readonly AvailableCommandMatch[];
  readonly onFocusIndexChange: (index: number) => void;
  readonly onSelect: (command: AvailableCommand) => void;
  readonly open: boolean;
};

export const ComposerCommandMenu: FC<ComposerCommandMenuProps> = ({
  focusedIndex,
  listboxId,
  matches,
  onFocusIndexChange,
  onSelect,
  open,
}) => (
  <ComposerMenuShell
    focusedIndex={focusedIndex}
    itemCount={matches.length}
    label="Commands"
    listboxId={listboxId}
    open={open}
  >
    {matches.map((match, index) => {
      const { command, field, positions } = match;
      const { name } = command;
      const description = command.description ?? '';
      const namePositions = field === 'name' ? positions : EMPTY_FZF_POSITIONS;
      const descriptionPositions = field === 'description' ? positions : EMPTY_FZF_POSITIONS;
      const isDollar = name.startsWith('$');
      const primary = (
        <span className="font-bold">
          {isDollar ? null : '/'}
          <HighlightFzfChars positions={namePositions} text={name} />
        </span>
      );
      const secondary =
        description.length === 0 ? undefined : (
          <HighlightFzfChars positions={descriptionPositions} text={description} />
        );

      return (
        <ComposerMenuRow
          index={index}
          itemCount={matches.length}
          key={command.name}
          listboxId={listboxId}
          onFocusIndexChange={onFocusIndexChange}
          onSelect={() => {
            onSelect(command);
          }}
          primary={primary}
          secondary={secondary}
          selected={index === focusedIndex}
          tooltip={description.length === 0 ? undefined : description}
        />
      );
    })}
  </ComposerMenuShell>
);
