import { useAtomSet, useAtomValue } from '@effect/atom-react';
import Switch from '@mui/material/Switch';
import type { FC } from 'react';

import {
  appOrchestratedAgentsAtom,
  nestHandoffTargetsSettingAtom,
  setNestHandoffTargetsAtomFn,
  userSettingsAtom,
} from '../atoms/boundHarnessAtoms.ts';
import { userSettingsEditsDisabled } from '../atoms/userSettings/userSettings.atoms.ts';
import { HandoffModesSettings } from './HandoffModesSettings.tsx';
import { SettingsRow, SettingsSection } from './SettingsSection.tsx';

/** Settings → Handoffs: the Experimental: Handoff toggle and per-mode Handoff prompts (inputs disabled while off). */
export const HandoffsSettingsPane: FC = () => {
  const settingsResult = useAtomValue(userSettingsAtom);
  const appOrchestratedAgents = useAtomValue(appOrchestratedAgentsAtom);
  const setAppOrchestratedAgents = useAtomSet(appOrchestratedAgentsAtom);
  const nestTargets = useAtomValue(nestHandoffTargetsSettingAtom);
  const setNestTargets = useAtomSet(setNestHandoffTargetsAtomFn);
  const editsDisabled = userSettingsEditsDisabled(settingsResult);

  return (
    <SettingsSection title="Handoffs">
      <SettingsRow
        title="Experimental: Handoff"
        description="Adds a Handoff button to the Session actions strip above the Composer, to continue a session on another agent. The handoff document is delivered through the local MCP hub that HOA always runs (it needs Node.js 22.16 or later). Takes effect immediately; running sessions are not restarted."
      >
        <Switch
          slotProps={{ input: { 'aria-label': 'Experimental: Handoff' } }}
          checked={appOrchestratedAgents}
          disabled={editsDisabled}
          onChange={(_event, checked) => {
            setAppOrchestratedAgents(checked);
          }}
        />
      </SettingsRow>
      <SettingsRow
        title="Nest Handoff targets"
        description="Nest Handoff targets under their source in the Sessions and Workstreams lists."
      >
        <Switch
          slotProps={{ input: { 'aria-label': 'Nest Handoff targets under their source in the session list' } }}
          checked={nestTargets}
          disabled={editsDisabled}
          onChange={(_event, checked) => {
            setNestTargets(checked);
          }}
        />
      </SettingsRow>
      <HandoffModesSettings disabled={editsDisabled || !appOrchestratedAgents} />
    </SettingsSection>
  );
};
