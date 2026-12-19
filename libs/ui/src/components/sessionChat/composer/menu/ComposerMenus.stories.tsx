import { ComposerCommandMenu } from './ComposerCommandMenu.tsx';
import { ComposerMentionMenu } from './ComposerMentionMenu.tsx';
import type { AvailableCommandMatch } from './filterAvailableCommands.ts';
import { EMPTY_FZF_POSITIONS } from './filterAvailableCommands.ts';
import type { FsListingMatch } from './filterFsListingEntries.ts';

const meta = { title: 'Prompt Composer/Composer menus' };
export default meta;

const noop = () => undefined;

const commands: readonly AvailableCommandMatch[] = [
  {
    command: { description: 'Show session status', isSkill: false, name: 'status' },
    field: 'name',
    positions: new Set([0, 1]),
  },
  {
    command: { description: 'Compact the conversation', isSkill: false, name: 'compact' },
    field: 'name',
    positions: EMPTY_FZF_POSITIONS,
  },
  { command: { isSkill: false, name: 'help' }, field: 'name', positions: EMPTY_FZF_POSITIONS },
];

const files: readonly FsListingMatch[] = [
  { entry: { kind: 'file', path: 'src/app.ts' }, positions: EMPTY_FZF_POSITIONS },
  { entry: { kind: 'dir', path: 'src/components/' }, positions: EMPTY_FZF_POSITIONS },
  { entry: { kind: 'file', path: 'README.md' }, positions: EMPTY_FZF_POSITIONS },
];

export const CommandMenu = () => (
  <ComposerCommandMenu
    focusedIndex={1}
    listboxId="story-commands"
    matches={commands}
    onFocusIndexChange={noop}
    onSelect={noop}
    open
  />
);

export const CommandMenuNoMatches = () => (
  <ComposerCommandMenu
    focusedIndex={0}
    listboxId="story-commands-empty"
    matches={[]}
    onFocusIndexChange={noop}
    onSelect={noop}
    open
  />
);

export const MentionMenu = () => (
  <ComposerMentionMenu
    focusedIndex={0}
    listboxId="story-mentions"
    loading={false}
    matches={files}
    onFocusIndexChange={noop}
    onSelect={noop}
    open
  />
);

export const MentionMenuLoading = () => (
  <ComposerMentionMenu
    focusedIndex={0}
    listboxId="story-mentions-loading"
    loading
    matches={[]}
    onFocusIndexChange={noop}
    onSelect={noop}
    open
  />
);

export const MentionMenuNoMatches = () => (
  <ComposerMentionMenu
    focusedIndex={0}
    listboxId="story-mentions-empty"
    loading={false}
    matches={[]}
    onFocusIndexChange={noop}
    onSelect={noop}
    open
  />
);
