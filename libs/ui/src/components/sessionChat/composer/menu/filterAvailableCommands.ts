import { catalogCommandKey } from '@lib/hoa-home';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { AvailableCommand } from '@lib/orchestration/harness/sessionUpdateReducer';
import { Fzf } from 'fzf';

import { isCommandHidden } from '../../../../host/commandVisibilityPrefs.ts';
import type { CommandVisibilityPrefs } from '../../../../host/commandVisibilityPrefs.ts';

export type ComposerCommandTriggerKind = 'dollar' | 'slash';

export type AvailableCommandMatchField = 'description' | 'name';

export type AvailableCommandMatch = {
  readonly command: AvailableCommand;
  readonly field: AvailableCommandMatchField;
  readonly positions: ReadonlySet<number>;
};

export const EMPTY_FZF_POSITIONS: ReadonlySet<number> = new Set();

/** Slash-command names hidden from the composer menu per agent. */
const HIDDEN_COMMAND_NAMES: Readonly<Partial<Record<AgentLaunchTarget, ReadonlySet<string>>>> = {
  'claude-agent-acp': new Set(['effect', 'fast']),
  'codex-acp': new Set(['logout']),
};

const matchesTriggerKind = (command: AvailableCommand, kind: ComposerCommandTriggerKind): boolean =>
  kind === 'dollar' ? command.isSkill : true;

/** Whether the app always hides this command for the launch target (so a Settings toggle could not change it). */
export const isBuiltInHiddenCommand = (launchTarget: AgentLaunchTarget, name: string): boolean =>
  HIDDEN_COMMAND_NAMES[launchTarget]?.has(name) ?? false;

const isHidden = (command: AvailableCommand, launchTarget: AgentLaunchTarget | undefined): boolean =>
  launchTarget !== undefined && isBuiltInHiddenCommand(launchTarget, command.name);

/** Character indices of the bare name within `command.name` (for exact-query highlight). */
export const bareNameMatchPositions = (name: string): ReadonlySet<number> => {
  const bare = catalogCommandKey(name);
  if (bare.length === 0) {
    return EMPTY_FZF_POSITIONS;
  }
  const start = name.startsWith('$') ? 1 : 0;
  const positions = new Set<number>();
  for (let index = 0; index < bare.length; index += 1) {
    positions.add(start + index);
  }
  return positions;
};

type FzfMatch = {
  readonly command: AvailableCommand;
  readonly positions: ReadonlySet<number>;
};

const fzfFind = (
  commands: readonly AvailableCommand[],
  query: string,
  selector: (command: AvailableCommand) => string,
): readonly FzfMatch[] =>
  new Fzf(commands, { selector }).find(query).map(result => ({
    command: result.item,
    positions: result.positions,
  }));

/**
 * Filter `availableCommands` for a trigger kind, keeping fzf match positions.
 * Empty query lists all of that kind (no positions); non-empty: exact bare-name
 * matches first, then fzf name hits, then description hits (no duplicates).
 * Per-agent hidden names and User-hidden commands (`visibility`) are dropped.
 */
export const filterAvailableCommandMatches = (
  availableCommands: readonly AvailableCommand[],
  kind: ComposerCommandTriggerKind,
  query: string,
  launchTarget?: AgentLaunchTarget,
  visibility?: CommandVisibilityPrefs,
): readonly AvailableCommandMatch[] => {
  const forKind = availableCommands.filter(
    command =>
      matchesTriggerKind(command, kind) &&
      !isHidden(command, launchTarget) &&
      !(
        launchTarget !== undefined &&
        visibility !== undefined &&
        isCommandHidden(visibility, launchTarget, command.name)
      ),
  );
  if (query.length === 0) {
    return forKind.map(command => ({ command, field: 'name' as const, positions: EMPTY_FZF_POSITIONS }));
  }
  if (forKind.length === 0) {
    return [];
  }

  const exact = forKind
    .filter(command => catalogCommandKey(command.name) === query)
    .map((command): AvailableCommandMatch => ({
      command,
      field: 'name',
      positions: bareNameMatchPositions(command.name),
    }));
  const remaining = forKind.filter(command => catalogCommandKey(command.name) !== query);
  const byName = fzfFind(remaining, query, command => command.name).map((match): AvailableCommandMatch => ({
    command: match.command,
    field: 'name',
    positions: match.positions,
  }));
  const seen = new Set(byName.map(match => match.command));
  const byDescription = fzfFind(remaining, query, command => command.description ?? '')
    .filter(match => !seen.has(match.command))
    .map((match): AvailableCommandMatch => ({
      command: match.command,
      field: 'description',
      positions: match.positions,
    }));
  return [...exact, ...byName, ...byDescription];
};
