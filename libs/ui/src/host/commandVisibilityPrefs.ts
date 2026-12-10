/** Hidden commands: pure helpers shared by the Composer menus and Settings > Providers (glossary: All, Provider override). */

import { catalogCommandKey } from '@lib/hoa-home';
import type { CatalogCommand } from '@lib/hoa-home';

import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { commandSourceOf } from './commandSource.ts';
import type { CommandSource } from './commandSource.ts';

export type CommandOverride = 'hide' | 'show';
export type CommandChoice = CommandOverride | 'inherit';

export type CommandVisibilityPrefs = {
  /** The All set: bare names hidden for every provider. */
  readonly hidden: readonly string[];
  /** Per launch target: bare name -> explicit choice. Sticky: kept even when equal to All. */
  readonly overrides: Readonly<Partial<Record<AgentLaunchTarget, Readonly<Record<string, CommandOverride>>>>>;
};

export const EMPTY_COMMAND_VISIBILITY_PREFS: CommandVisibilityPrefs = { hidden: [], overrides: {} };

/** The override for a launch target, if any. */
export const overrideOf = (
  prefs: CommandVisibilityPrefs,
  launchTarget: AgentLaunchTarget,
  name: string,
): CommandOverride | undefined => prefs.overrides[launchTarget]?.[catalogCommandKey(name)];

export const isHiddenInAll = (prefs: CommandVisibilityPrefs, name: string): boolean =>
  prefs.hidden.includes(catalogCommandKey(name));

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
      next.add(catalogCommandKey(name));
    } else {
      next.delete(catalogCommandKey(name));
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
  const { [catalogCommandKey(name)]: _removed, ...rest } = prefs.overrides[launchTarget] ?? {};
  const forTarget = choice === 'inherit' ? rest : { ...rest, [catalogCommandKey(name)]: choice };
  const { [launchTarget]: _target, ...others } = prefs.overrides;
  return {
    ...prefs,
    overrides: Object.keys(forTarget).length === 0 ? others : { ...others, [launchTarget]: forTarget },
  };
};

/** Pin every given command as shown or hidden for one provider. Sticky: an override is written even when it equals All. */
export const setProviderOverrides = (
  prefs: CommandVisibilityPrefs,
  launchTarget: AgentLaunchTarget,
  names: readonly string[],
  choice: CommandOverride,
): CommandVisibilityPrefs => names.reduce((acc, name) => setOverride(acc, launchTarget, name, choice), prefs);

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

export type CommandRow = {
  readonly description?: string;
  /** Launch targets whose catalog has this command. */
  readonly loadedIn: readonly AgentLaunchTarget[];
  /** Bare name. */
  readonly name: string;
  /** The best known source across the providers that load it; Other when none does. */
  readonly source: CommandSource;
};

/** How specific a source is: when providers disagree on one command, the most specific wins. */
const SOURCE_RANK: Readonly<Record<CommandSource['kind'], number>> = {
  builtin: 1,
  global: 2,
  other: 0,
  plugin: 4,
  project: 3,
};
const moreSpecific = (a: CommandSource, b: CommandSource): CommandSource =>
  SOURCE_RANK[b.kind] > SOURCE_RANK[a.kind] ? b : a;

/**
 * Rows of the Settings table. All view (`scope` `'all'`): the catalogs of the active providers, plus every All-hidden key.
 * Provider view: that provider's catalog, plus every key it has an override for. Anything else is omitted.
 * Built-in hidden commands (never in the menu, so Show would do nothing) are left out of a provider's rows, and out of
 * All when every provider that has them hides them.
 */
export const visibleRows = (
  prefs: CommandVisibilityPrefs,
  scope: 'all' | AgentLaunchTarget,
  catalogs: Readonly<Partial<Record<AgentLaunchTarget, readonly CatalogCommand[]>>>,
  activeTargets: readonly AgentLaunchTarget[],
  isBuiltInHidden: (launchTarget: AgentLaunchTarget, name: string) => boolean,
): readonly CommandRow[] => {
  const rows = new Map<
    string,
    { entry: CatalogCommand | undefined; loadedIn: AgentLaunchTarget[]; source: CommandSource }
  >();
  const add = (key: string, entry: CatalogCommand | undefined, target: AgentLaunchTarget | undefined) => {
    const row = rows.get(key) ?? { entry: undefined, loadedIn: [], source: { kind: 'other' } };
    row.entry ??= entry;
    if (entry !== undefined) {
      row.source = moreSpecific(row.source, commandSourceOf(entry));
    }
    if (target !== undefined && !row.loadedIn.includes(target)) {
      row.loadedIn.push(target);
    }
    rows.set(key, row);
  };
  const sources = scope === 'all' ? activeTargets : [scope];
  for (const target of sources) {
    for (const entry of catalogs[target] ?? []) {
      if (scope === 'all' || !isBuiltInHidden(target, entry.name)) {
        add(catalogCommandKey(entry.name), entry, target);
      }
    }
  }
  const pinned = scope === 'all' ? prefs.hidden : Object.keys(prefs.overrides[scope] ?? {});
  for (const key of pinned) {
    if (!rows.has(key)) {
      add(key, undefined, undefined);
    }
  }
  return [...rows]
    .filter(
      ([key, { loadedIn }]) =>
        scope !== 'all' || loadedIn.length === 0 || !loadedIn.every(target => isBuiltInHidden(target, key)),
    )
    .map(([key, { entry, loadedIn, source }]) => ({
      ...(entry?.description === undefined ? {} : { description: entry.description }),
      loadedIn,
      name: key,
      source,
    }));
};

export type CommandRowGroup = {
  readonly key: string;
  readonly rows: readonly CommandRow[];
  readonly title: string;
};

const FIXED_GROUPS = [
  { key: 'builtin', title: 'Built-in' },
  { key: 'global', title: 'Global' },
  { key: 'project', title: 'Project' },
] as const;

/** Rows by source: Built-in, Global, Project, each Plugin by name, then Other. Empty groups are dropped. */
export const groupCommandRows = (rows: readonly CommandRow[]): readonly CommandRowGroup[] => {
  const ofKind = (kind: CommandSource['kind']) => rows.filter(row => row.source.kind === kind);
  const plugins = [
    ...new Set(rows.flatMap(row => (row.source.kind === 'plugin' ? [row.source.plugin] : []))),
  ].toSorted();
  const groups: readonly CommandRowGroup[] = [
    ...FIXED_GROUPS.map(({ key, title }) => ({ key, rows: ofKind(key), title })),
    ...plugins.map(plugin => ({
      key: `plugin:${plugin}`,
      rows: rows.filter(row => row.source.kind === 'plugin' && row.source.plugin === plugin),
      title: `Plugin: ${plugin}`,
    })),
    { key: 'other', rows: ofKind('other'), title: 'Other' },
  ];
  return groups.filter(group => group.rows.length > 0);
};
