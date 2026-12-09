import { useAtomSet, useAtomValue } from '@effect/atom-react';
import Switch from '@mui/material/Switch';
import type { FC } from 'react';

import { userSettingsAtom, workstreamsSettingAtom } from '../atoms/boundHarnessAtoms.ts';
import { userSettingsEditsDisabled } from '../atoms/userSettings/userSettings.atoms.ts';
import { SettingsRow, SettingsSection } from './SettingsSection.tsx';

/** Settings → Workstreams: the experimental Workstreams page toggle. */
export const WorkstreamsSettingsPane: FC = () => {
  const settingsResult = useAtomValue(userSettingsAtom);
  const workstreams = useAtomValue(workstreamsSettingAtom);
  const setWorkstreams = useAtomSet(workstreamsSettingAtom);
  const editsDisabled = userSettingsEditsDisabled(settingsResult);

  return (
    <SettingsSection title="Workstreams">
      <SettingsRow
        title="Experimental: Workstreams"
        description="Adds a Workstreams page: group sessions into Workstreams that follow external work items. Sessions in a Workstream leave the Sessions page while this is on."
      >
        <Switch
          slotProps={{ input: { 'aria-label': 'Experimental: Workstreams' } }}
          checked={workstreams}
          disabled={editsDisabled}
          onChange={(_event, checked) => {
            setWorkstreams(checked);
          }}
        />
      </SettingsRow>
    </SettingsSection>
  );
};
