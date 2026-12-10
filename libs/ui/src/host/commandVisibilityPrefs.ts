/** Hidden commands: pure helpers shared by the Composer menus and Settings > Providers (glossary: All, Provider override). */

import type { AgentLaunchTarget } from './agentLaunchTarget.ts';

export type CommandOverride = 'hide' | 'show';
export type CommandChoice = CommandOverride | 'inherit';

export type CommandVisibilityPrefs = {
  /** The All set: bare names hidden for every provider. */
  readonly hidden: readonly string[];
  /** Per launch target: bare name -> explicit choice. Sticky: kept even when equal to All. */
  readonly overrides: Readonly<Partial<Record<AgentLaunchTarget, Readonly<Record<string, CommandOverride>>>>>;
};

export const EMPTY_COMMAND_VISIBILITY_PREFS: CommandVisibilityPrefs = { hidden: [], overrides: {} };

/** Key shared by a command across providers: the name without a leading `$`. */
export const commandKey = (name: string): string => (name.startsWith('$') ? name.slice(1) : name);

/** The override for a launch target, if any. */
export const overrideOf = (
  prefs: CommandVisibilityPrefs,
  launchTarget: AgentLaunchTarget,
  name: string,
): CommandOverride | undefined => prefs.overrides[launchTarget]?.[commandKey(name)];

export const isHiddenInAll = (prefs: CommandVisibilityPrefs, name: string): boolean =>
  prefs.hidden.includes(commandKey(name));

/** The override wins, else the All set. */
export const isCommandHidden = (
  prefs: CommandVisibilityPrefs,
  launchTarget: AgentLaunchTarget,
  name: string,
): boolean => {
  const override = overrideOf(prefs, launchTarget, name);
  return override === undefined ? isHiddenInAll(prefs, name) : override === 'hide';
};

/** Hide or show every given command in All. Other keys in the set are kept. */
export const setAllHidden = (
  prefs: CommandVisibilityPrefs,
  names: readonly string[],
  hide: boolean,
): CommandVisibilityPrefs => {
  const next = new Set(prefs.hidden);
  for (const name of names) {
    if (hide) {
      next.add(commandKey(name));
    } else {
      next.delete(commandKey(name));
    }
  }
  return { ...prefs, hidden: [...next] };
};

/** Set a Provider override; `inherit` removes it. */
export const setOverride = (
  prefs: CommandVisibilityPrefs,
  launchTarget: AgentLaunchTarget,
  name: string,
  choice: CommandChoice,
): CommandVisibilityPrefs => {
  const { [commandKey(name)]: _removed, ...rest } = prefs.overrides[launchTarget] ?? {};
  const forTarget = choice === 'inherit' ? rest : { ...rest, [commandKey(name)]: choice };
  const { [launchTarget]: _target, ...others } = prefs.overrides;
  return {
    ...prefs,
    overrides: Object.keys(forTarget).length === 0 ? others : { ...others, [launchTarget]: forTarget },
  };
};

/** Clear the All set; overrides stay. */
export const resetAll = (prefs: CommandVisibilityPrefs): CommandVisibilityPrefs => ({ ...prefs, hidden: [] });

/** Clear every override of one launch target. */
export const resetProvider = (
  prefs: CommandVisibilityPrefs,
  launchTarget: AgentLaunchTarget,
): CommandVisibilityPrefs => {
  const { [launchTarget]: _removed, ...others } = prefs.overrides;
  return { ...prefs, overrides: others };
};

export const overrideCount = (prefs: CommandVisibilityPrefs, launchTarget: AgentLaunchTarget): number =>
  Object.keys(prefs.overrides[launchTarget] ?? {}).length;

export type CatalogEntry = {
  readonly description?: string;
  readonly isSkill: boolean;
  readonly name: string;
};

export type CommandRow = {
  readonly description?: string;
  readonly isSkill: boolean;
  readonly key: string;
  /** Launch targets whose catalog has this command. */
  readonly loadedIn: readonly AgentLaunchTarget[];
  /** Bare name. */
  readonly name: string;
};

/**
 * Rows of the Settings table. All view (`scope` `'all'`): the catalogs of the active providers, plus every All-hidden key.
 * Provider view: that provider's catalog, plus every key it has an override for. Anything else is omitted.
 */
export const visibleRows = (
  prefs: CommandVisibilityPrefs,
  scope: 'all' | AgentLaunchTarget,
  catalogs: Readonly<Partial<Record<AgentLaunchTarget, readonly CatalogEntry[]>>>,
  activeTargets: readonly AgentLaunchTarget[],
): readonly CommandRow[] => {
  const rows = new Map<string, { entry: CatalogEntry | undefined; loadedIn: AgentLaunchTarget[] }>();
  const add = (key: string, entry: CatalogEntry | undefined, target: AgentLaunchTarget | undefined) => {
    const row = rows.get(key) ?? { entry: undefined, loadedIn: [] };
    row.entry ??= entry;
    if (target !== undefined) {
      row.loadedIn.push(target);
    }
    rows.set(key, row);
  };
  const sources = scope === 'all' ? activeTargets : [scope];
  for (const target of sources) {
    for (const entry of catalogs[target] ?? []) {
      add(commandKey(entry.name), entry, target);
    }
  }
  const pinned = scope === 'all' ? prefs.hidden : Object.keys(prefs.overrides[scope] ?? {});
  for (const key of pinned) {
    if (!rows.has(key)) {
      add(key, undefined, undefined);
    }
  }
  return [...rows].map(([key, { entry, loadedIn }]) => ({
    ...(entry?.description === undefined ? {} : { description: entry.description }),
    isSkill: entry?.isSkill ?? false,
    key,
    loadedIn,
    name: key,
  }));
};
