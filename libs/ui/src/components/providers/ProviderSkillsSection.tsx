/** Settings > Providers > Skills & commands: hide commands and skills from the Composer `/` and `$` menus (Hidden command). */
import { useAtomSet, useAtomValue } from '@effect/atom-react';
import type { CatalogCommand } from '@lib/hoa-home';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { useMemo, useState } from 'react';
import type { FC } from 'react';

import { commandCatalogByLaunchTargetAtom } from '../../atoms/backendState.atoms.ts';
import { commandVisibilityPrefsAtom, setCommandVisibilityPrefsAtomFn } from '../../atoms/boundHarnessAtoms.ts';
import type { AgentLaunchTarget } from '../../host/agentLaunchTarget.ts';
import { agentLaunchTargetLabel } from '../../host/agentLaunchTarget.ts';
import {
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
import { FONT_FAMILY_MONO } from '../../theme/tokens.ts';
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

const GROUPS = [
  { isSkill: false, title: 'Commands' },
  { isSkill: true, title: 'Skills' },
] as const;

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
    <Box aria-label="Composer menu preview" role="region" sx={{ flex: 1, minWidth: 0 }}>
      <Tabs
        onChange={(_event, value: 'dollar' | 'slash') => {
          setKind(value);
        }}
        sx={{ minHeight: 36 }}
        value={kind}
      >
        <Tab label="/" sx={{ minHeight: 36 }} value="slash" />
        <Tab label="$" sx={{ minHeight: 36 }} value="dollar" />
      </Tabs>
      <Stack sx={{ maxHeight: 320, overflow: 'auto', pt: 1 }}>
        {matches.length === 0 ? (
          <Typography color="text.secondary" sx={{ px: 1 }} variant="body2">
            Nothing to show.
          </Typography>
        ) : (
          matches.map(({ command }) => (
            <Box key={command.name} sx={{ px: 1, py: 0.5 }}>
              <Typography noWrap sx={{ fontFamily: FONT_FAMILY_MONO, fontSize: 12 }}>
                {kind === 'slash' && !command.name.startsWith('$') ? '/' : ''}
                {command.name}
              </Typography>
              {command.description === undefined ? null : (
                <Typography color="text.secondary" noWrap sx={{ fontSize: 11 }}>
                  {command.description}
                </Typography>
              )}
            </Box>
          ))
        )}
      </Stack>
    </Box>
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

  return (
    <Box component="section">
      <SectionTitle>Skills & commands</SectionTitle>
      <Group>
        <Stack sx={{ gap: 2, p: 2.5 }}>
          <Typography color="text.secondary" variant="body2">
            Applies to every project. Hiding only removes entries from the <code>/</code> and <code>$</code> menus; the
            agent still loads and can invoke them.
          </Typography>
          <Stack direction="row" sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
            <Select
              inputProps={{ 'aria-label': 'Scope' }}
              onChange={event => {
                setScope(event.target.value);
              }}
              size="small"
              value={effectiveScope}
            >
              <MenuItem value="all">All providers</MenuItem>
              {activeTargets.map(launchTarget => {
                const count = overrideCount(prefs, launchTarget);
                return (
                  <MenuItem key={launchTarget} value={launchTarget}>
                    {agentLaunchTargetLabel(launchTarget)}
                    {count > 0 ? ` (${count})` : ''}
                  </MenuItem>
                );
              })}
            </Select>
            <TextField
              onChange={event => {
                setFilter(event.target.value);
              }}
              placeholder="Filter by name or description"
              size="small"
              slotProps={{ htmlInput: { 'aria-label': 'Filter commands and skills' } }}
              sx={{ flex: 1, minWidth: 160 }}
              value={filter}
            />
            <Button disabled={resetCount === 0} onClick={reset} size="small">
              {effectiveScope === 'all' ? `Unhide all (${resetCount})` : `Reset to All (${resetCount})`}
            </Button>
          </Stack>
          <Stack sx={{ alignItems: 'flex-start', flexDirection: { md: 'row', xs: 'column' }, gap: 2 }}>
            <Box sx={{ flex: 2, minWidth: 0, width: '100%' }}>
              {rows.length === 0 ? (
                <Typography color="text.secondary" variant="body2">
                  No commands or skills yet. They appear once a session has started.
                </Typography>
              ) : (
                GROUPS.map(group => {
                  const groupRows = rows.filter(row => row.isSkill === group.isSkill);
                  if (groupRows.length === 0) {
                    return null;
                  }
                  const shownCount = groupRows.filter(shownIn).length;
                  return (
                    <Box key={group.title} sx={{ mb: 1 }}>
                      <Stack direction="row" sx={{ alignItems: 'center' }}>
                        <Checkbox
                          checked={shownCount === groupRows.length}
                          indeterminate={shownCount > 0 && shownCount < groupRows.length}
                          onChange={() => {
                            toggleGroup(groupRows);
                          }}
                          size="small"
                          slotProps={{ input: { 'aria-label': `Show all ${group.title}` } }}
                        />
                        <Typography sx={{ fontWeight: 600 }} variant="body2">
                          {group.title} ({groupRows.length})
                        </Typography>
                      </Stack>
                      {groupRows.map(row => (
                        <Stack
                          direction="row"
                          key={row.name}
                          sx={{ '&:hover': { bgcolor: 'action.hover' }, alignItems: 'center', gap: 1, pl: 1, py: 0.25 }}
                        >
                          <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Typography
                              noWrap
                              sx={{ fontFamily: FONT_FAMILY_MONO, fontSize: 13, opacity: shownIn(row) ? 1 : 0.5 }}
                            >
                              {row.name}
                              {effectiveScope !== 'all' && overrideOf(prefs, effectiveScope, row.name) !== undefined
                                ? ' •'
                                : ''}
                            </Typography>
                            {row.description === undefined ? null : (
                              <Typography color="text.secondary" noWrap sx={{ fontSize: 11 }}>
                                {row.description}
                              </Typography>
                            )}
                          </Box>
                          {effectiveScope === 'all' ? (
                            <>
                              <Stack direction="row" sx={{ gap: 0.5 }}>
                                {row.loadedIn.map(launchTarget => (
                                  <AgentLaunchTargetIcon key={launchTarget} launchTarget={launchTarget} size={14} />
                                ))}
                              </Stack>
                              <Switch
                                checked={shownIn(row)}
                                onChange={(_event, checked) => {
                                  toggleRow(row, checked);
                                }}
                                slotProps={{ input: { 'aria-label': `Show ${row.name}` } }}
                              />
                            </>
                          ) : (
                            <ToggleButtonGroup
                              aria-label={`${row.name} visibility`}
                              exclusive
                              onChange={(_event, choice: CommandChoice | null) => {
                                if (choice === null) {
                                  return;
                                }
                                commit(
                                  setOverride(prefs, effectiveScope, row.name, choice),
                                  STATE_OF_CHOICE[choice],
                                  1,
                                );
                              }}
                              size="small"
                              value={overrideOf(prefs, effectiveScope, row.name) ?? 'inherit'}
                            >
                              <ToggleButton value="inherit">
                                Inherit ({isHiddenInAll(prefs, row.name) ? 'hidden' : 'shown'})
                              </ToggleButton>
                              <ToggleButton value="show">Show</ToggleButton>
                              <ToggleButton value="hide">Hide</ToggleButton>
                            </ToggleButtonGroup>
                          )}
                        </Stack>
                      ))}
                    </Box>
                  );
                })
              )}
            </Box>
            {target === undefined ? null : (
              <Stack sx={{ flex: 1, gap: 1, minWidth: 0, width: '100%' }}>
                {effectiveScope === 'all' ? (
                  <Select
                    inputProps={{ 'aria-label': 'Preview provider' }}
                    onChange={event => {
                      setPreviewTarget(event.target.value);
                    }}
                    size="small"
                    value={target}
                  >
                    {activeTargets.map(launchTarget => (
                      <MenuItem key={launchTarget} value={launchTarget}>
                        {agentLaunchTargetLabel(launchTarget)}
                      </MenuItem>
                    ))}
                  </Select>
                ) : null}
                <Preview catalogCommands={catalogs[target]?.commands ?? []} launchTarget={target} prefs={prefs} />
              </Stack>
            )}
          </Stack>
        </Stack>
      </Group>
    </Box>
  );
};
