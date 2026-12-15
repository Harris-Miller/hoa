import { Button } from '#ui/shadcn-io/button';
import { Switch } from '#ui/shadcn-io/switch';

import { SettingsRow, SettingsSection } from './SettingsSection.tsx';

const meta = { title: 'Settings/Section' };
export default meta;

export const CommonStates = () => (
  <SettingsSection title="Preferences">
    <SettingsRow title="Enabled" description="An enabled preference.">
      <Switch aria-label="Enabled" defaultChecked />
    </SettingsRow>
    <SettingsRow title="Unavailable" description="A disabled preference.">
      <Switch aria-label="Unavailable" disabled />
    </SettingsRow>
    <SettingsRow title="Action" description="A preference with an action." below="Additional information.">
      <Button variant="outline">Open</Button>
    </SettingsRow>
  </SettingsSection>
);
