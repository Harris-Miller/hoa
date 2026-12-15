/** Settings > Providers > Skills & commands: hide commands and skills from the Composer `/` and `$` menus (Hidden command). */
import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { CatalogCommand } from '@lib/hoa-home';
import { useMemo, useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/shadcn/button';
import { Checkbox } from '#ui/shadcn/checkbox';
import { Input } from '#ui/shadcn/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#ui/shadcn/select';
import { Switch } from '#ui/shadcn/switch';
import { Tabs, TabsList, TabsTrigger } from '#ui/shadcn/tabs';
import { ToggleGroup, ToggleGroupItem } from '#ui/shadcn/toggle-group';

import { commandCatalogByLaunchTargetAtom } from '../../atoms/backendState.atoms.ts';
import { commandVisibilityPrefsAtom, setCommandVisibilityPrefsAtomFn } from '../../atoms/boundHarnessAtoms.ts';
import type { AgentLaunchTarget } from '../../host/agentLaunchTarget.ts';
import { agentLaunchTargetLabel } from '../../host/agentLaunchTarget.ts';
import {
  groupCommandRows,
  isCommandHidden,
  isHiddenInAll,
  overrideCount,
  overrideOf,
  resetAll,
  resetProvider,
  setAllHidden,
  setOverride,
  setProviderOverrides,
  visibleRows,
} from '../../host/commandVisibilityPrefs.ts';
import type { CommandChoice, CommandRow, CommandVisibilityPrefs } from '../../host/commandVisibilityPrefs.ts';
import { AgentLaunchTargetIcon } from '../AgentLaunchTargetIcon.tsx';
import {
  filterAvailableCommandMatches,
  isBuiltInHiddenCommand,
} from '../sessionChat/composer/menu/filterAvailableCommands.ts';
import { SettingsGroup as Group, SettingsSectionTitle as SectionTitle } from '../SettingsSection.tsx';

type Scope = 'all' | AgentLaunchTarget;

/** The analytics state a Provider choice resolves to. */
const STATE_OF_CHOICE = { hide: 'hidden', inherit: 'inherit', show: 'shown' } as const satisfies Record<
  CommandChoice,
  'hidden' | 'inherit' | 'shown'
>;

const matchesFilter = (row: CommandRow, filter: string): boolean => {
  const needle = filter.trim().toLowerCase();
  return (
    needle === '' || row.name.toLowerCase().includes(needle) || (row.description ?? '').toLowerCase().includes(needle)
  );
};

const Preview: FC<{
  readonly catalogCommands: readonly CatalogCommand[];
  readonly launchTarget: AgentLaunchTarget;
  readonly prefs: CommandVisibilityPrefs;
}> = ({ catalogCommands, launchTarget, prefs }) => {
  const [kind, setKind] = useState<'dollar' | 'slash'>('slash');
  const matches = filterAvailableCommandMatches(catalogCommands, kind, '', launchTarget, prefs);
  return (
    <div aria-label="Composer menu preview" className="min-w-0 flex-1" role="region">
      <Tabs
        onValueChange={value => {
          setKind(value === 'dollar' ? 'dollar' : 'slash');
        }}
        value={kind}
      >
        <TabsList>
          <TabsTrigger value="slash">/</TabsTrigger>
          <TabsTrigger value="dollar">$</TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="flex max-h-80 flex-col overflow-auto pt-2">
        {matches.length === 0 ? (
          <p className="px-2 text-sm text-muted-foreground">Nothing to show.</p>
        ) : (
          matches.map(({ command }) => (
            <div className="px-2 py-1" key={command.name}>
              <div className="truncate font-mono text-xs">
                {kind === 'slash' && !command.name.startsWith('$') ? '/' : ''}
                {command.name}
              </div>
              {command.description === undefined ? null : (
                <div className="truncate text-xs text-muted-foreground">{command.description}</div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export const ProviderSkillsSection: FC<{ readonly activeTargets: readonly AgentLaunchTarget[] }> = ({
  activeTargets,
}) => {
  const prefs = useAtomValue(commandVisibilityPrefsAtom);
  const catalogs = useAtomValue(commandCatalogByLaunchTargetAtom);
  const write = useAtomSet(setCommandVisibilityPrefsAtomFn);
  const [scope, setScope] = useState<Scope>('all');
  const [filter, setFilter] = useState('');
  const [previewTarget, setPreviewTarget] = useState<AgentLaunchTarget | undefined>(undefined);

  // A scope whose provider was switched off falls back to All.
  const effectiveScope: Scope = scope === 'all' || activeTargets.includes(scope) ? scope : 'all';
  const target: AgentLaunchTarget | undefined =
    effectiveScope === 'all'
      ? (activeTargets.find(candidate => candidate === previewTarget) ?? activeTargets[0])
      : effectiveScope;

  const entries = useMemo(
    () => Object.fromEntries(Object.entries(catalogs).map(([key, doc]) => [key, doc.commands])),
    [catalogs],
  );
  const rows = useMemo(
    () =>
      visibleRows(prefs, effectiveScope, entries, activeTargets, isBuiltInHiddenCommand).filter(row =>
        matchesFilter(row, filter),
      ),
    [prefs, effectiveScope, entries, activeTargets, filter],
  );

  const shownIn = (row: CommandRow): boolean =>
    effectiveScope === 'all' ? !isHiddenInAll(prefs, row.name) : !isCommandHidden(prefs, effectiveScope, row.name);

  const scopeKind = effectiveScope === 'all' ? 'all' : 'provider';
  const commit = (next: CommandVisibilityPrefs, state: 'hidden' | 'inherit' | 'shown', count: number) => {
    write({ count, prefs: next, scope: scopeKind, state });
  };

  const toggleRow = (row: CommandRow, show: boolean) => {
    if (effectiveScope === 'all') {
      commit(setAllHidden(prefs, [row.name], !show), show ? 'shown' : 'hidden', 1);
    } else {
      commit(setOverride(prefs, effectiveScope, row.name, show ? 'show' : 'hide'), show ? 'shown' : 'hidden', 1);
    }
  };

  const toggleGroup = (groupRows: readonly CommandRow[]) => {
    const hide = groupRows.every(shownIn);
    if (effectiveScope === 'all') {
      commit(
        setAllHidden(
          prefs,
          groupRows.map(row => row.name),
          hide,
        ),
        hide ? 'hidden' : 'shown',
        groupRows.length,
      );
    } else {
      commit(
        setProviderOverrides(
          prefs,
          effectiveScope,
          groupRows.map(row => row.name),
          hide ? 'hide' : 'show',
        ),
        hide ? 'hidden' : 'shown',
        groupRows.length,
      );
    }
  };

  const resetCount = effectiveScope === 'all' ? prefs.hidden.length : overrideCount(prefs, effectiveScope);
  const reset = () => {
    write({
      count: resetCount,
      prefs: effectiveScope === 'all' ? resetAll(prefs) : resetProvider(prefs, effectiveScope),
      scope: scopeKind,
      state: 'reset',
    });
  };

  const scopeItems = [
    { label: 'All providers', value: 'all' },
    ...activeTargets.map(launchTarget => {
      const count = overrideCount(prefs, launchTarget);
      return { label: `${agentLaunchTargetLabel(launchTarget)}${count > 0 ? ` (${count})` : ''}`, value: launchTarget };
    }),
  ];
  const previewItems = activeTargets.map(launchTarget => ({
    label: agentLaunchTargetLabel(launchTarget),
    value: launchTarget,
  }));

  return (
    <section>
      <SectionTitle>Skills & commands</SectionTitle>
      <Group>
        <div className="flex flex-col gap-4 p-4">
          <p className="text-sm text-muted-foreground">
            Applies to every project. Hiding only removes entries from the <code>/</code> and <code>$</code> menus; the
            agent still loads and can invoke them.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              items={scopeItems}
              onValueChange={value => {
                if (value !== null) {
                  setScope(value);
                }
              }}
              value={effectiveScope}
            >
              <SelectTrigger aria-label="Scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {scopeItems.map(item => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              aria-label="Filter commands and skills"
              className="min-w-40 flex-1"
              onChange={event => {
                setFilter(event.target.value);
              }}
              placeholder="Filter by name or description"
              value={filter}
            />
            <Button disabled={resetCount === 0} onClick={reset} size="sm" variant="ghost">
              {effectiveScope === 'all' ? `Unhide all (${resetCount})` : `Reset to All (${resetCount})`}
            </Button>
          </div>
          <div className="flex flex-col items-start gap-4 md:flex-row">
            <div className="w-full min-w-0 flex-2">
              {rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No commands or skills yet. They appear once a session has started.
                </p>
              ) : (
                groupCommandRows(rows).map(({ key, rows: groupRows, title }) => {
                  const shownCount = groupRows.filter(shownIn).length;
                  return (
                    <div className="mb-2" key={key}>
                      <div className="flex items-center gap-2">
                        <Checkbox
                          aria-label={`Show all ${title}`}
                          checked={shownCount === groupRows.length}
                          indeterminate={shownCount > 0 && shownCount < groupRows.length}
                          onCheckedChange={() => {
                            toggleGroup(groupRows);
                          }}
                        />
                        <span className="text-sm font-semibold">
                          {title} ({groupRows.length})
                        </span>
                      </div>
                      {groupRows.map(row => (
                        <div className="flex items-center gap-2 py-1 pl-2 hover:bg-muted" key={row.name}>
                          <div className="min-w-0 flex-1">
                            <div className={`truncate font-mono text-xs ${shownIn(row) ? '' : 'opacity-50'}`}>
                              {row.name}
                              {effectiveScope !== 'all' && overrideOf(prefs, effectiveScope, row.name) !== undefined
                                ? ' •'
                                : ''}
                            </div>
                            {row.description === undefined ? null : (
                              <div className="truncate text-xs text-muted-foreground">{row.description}</div>
                            )}
                          </div>
                          {effectiveScope === 'all' ? (
                            <>
                              <div className="flex gap-1">
                                {row.loadedIn.map(launchTarget => (
                                  <AgentLaunchTargetIcon key={launchTarget} launchTarget={launchTarget} size={14} />
                                ))}
                              </div>
                              <Switch
                                aria-label={`Show ${row.name}`}
                                checked={shownIn(row)}
                                onCheckedChange={checked => {
                                  toggleRow(row, checked);
                                }}
                              />
                            </>
                          ) : (
                            <ToggleGroup
                              aria-label={`${row.name} visibility`}
                              onValueChange={values => {
                                const choice = values[0] as CommandChoice | undefined;
                                if (choice === undefined) {
                                  return;
                                }
                                commit(
                                  setOverride(prefs, effectiveScope, row.name, choice),
                                  STATE_OF_CHOICE[choice],
                                  1,
                                );
                              }}
                              size="sm"
                              spacing={0}
                              value={[overrideOf(prefs, effectiveScope, row.name) ?? 'inherit']}
                              variant="outline"
                            >
                              <ToggleGroupItem value="inherit">
                                Inherit ({isHiddenInAll(prefs, row.name) ? 'hidden' : 'shown'})
                              </ToggleGroupItem>
                              <ToggleGroupItem value="show">Show</ToggleGroupItem>
                              <ToggleGroupItem value="hide">Hide</ToggleGroupItem>
                            </ToggleGroup>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })
              )}
            </div>
            {target === undefined ? null : (
              <div className="flex w-full min-w-0 flex-1 flex-col gap-2">
                {effectiveScope === 'all' ? (
                  <Select
                    items={previewItems}
                    onValueChange={value => {
                      if (value !== null) {
                        setPreviewTarget(value);
                      }
                    }}
                    value={target}
                  >
                    <SelectTrigger aria-label="Preview provider">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {previewItems.map(item => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
                <Preview catalogCommands={catalogs[target]?.commands ?? []} launchTarget={target} prefs={prefs} />
              </div>
            )}
          </div>
        </div>
      </Group>
    </section>
  );
};
