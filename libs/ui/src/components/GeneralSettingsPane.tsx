import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { AsyncResult } from 'effect/reactivity';
import { useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/shadcn-io/button';
import { Switch } from '#ui/shadcn-io/switch';
import { Textarea } from '#ui/shadcn-io/textarea';

import {
  alwaysHiddenGlobsAtom,
  confirmSessionDeleteAtom,
  developerModeAtom,
  keepAwakeEnabledAtom,
  keepAwakeSupportedAtom,
  midTurnSendAtom,
  notificationsEnabledAtom,
  notificationSoundEnabledAtom,
  notifierSupportedAtom,
  notifyOnlyWhenUnfocusedAtom,
  userSettingsAtom,
} from '../atoms/boundHarnessAtoms.ts';
import { userSettingsEditsDisabled } from '../atoms/userSettings/userSettings.atoms.ts';
import { SettingsRow, SettingsSection } from './SettingsSection.tsx';
import { VscodeExtensionSettingsSection } from './VscodeExtensionSettingsSection.tsx';

/** Settings → General: User settings toggles shared across hosts. */
export const GeneralSettingsPane: FC = () => {
  const settingsResult = useAtomValue(userSettingsAtom);
  const confirmSessionDelete = useAtomValue(confirmSessionDeleteAtom);
  const setConfirmSessionDelete = useAtomSet(confirmSessionDeleteAtom);
  const developerMode = useAtomValue(developerModeAtom);
  const setDeveloperMode = useAtomSet(developerModeAtom);
  const midTurnSend = useAtomValue(midTurnSendAtom);
  const setMidTurnSend = useAtomSet(midTurnSendAtom);
  const notificationsOn = useAtomValue(notificationsEnabledAtom);
  const setNotificationsOn = useAtomSet(notificationsEnabledAtom);
  const notificationSoundOn = useAtomValue(notificationSoundEnabledAtom);
  const setNotificationSoundOn = useAtomSet(notificationSoundEnabledAtom);
  const notifyOnlyWhenUnfocused = useAtomValue(notifyOnlyWhenUnfocusedAtom);
  const setNotifyOnlyWhenUnfocused = useAtomSet(notifyOnlyWhenUnfocusedAtom);
  const notifierSupported = useAtomValue(notifierSupportedAtom);
  const keepAwakeOn = useAtomValue(keepAwakeEnabledAtom);
  const setKeepAwakeOn = useAtomSet(keepAwakeEnabledAtom);
  const keepAwakeSupported = AsyncResult.getOrElse(useAtomValue(keepAwakeSupportedAtom), () => true);
  const alwaysHiddenGlobs = useAtomValue(alwaysHiddenGlobsAtom);
  const setAlwaysHiddenGlobs = useAtomSet(alwaysHiddenGlobsAtom);
  /** Draft text so Enter can open a new line; atom normalize runs on blur. */
  const [alwaysHiddenGlobsDraft, setAlwaysHiddenGlobsDraft] = useState<string | undefined>(undefined);
  const alwaysHiddenGlobsText = alwaysHiddenGlobsDraft ?? alwaysHiddenGlobs.join('\n');
  const editsDisabled = userSettingsEditsDisabled(settingsResult);

  return (
    <div className="space-y-2">
      <VscodeExtensionSettingsSection />
      <SettingsSection title="Sessions">
        <SettingsRow
          title="Confirm before deleting a session"
          description="Ask for confirmation before permanently deleting a session."
        >
          <Switch
            aria-label="Confirm before deleting a session"
            checked={confirmSessionDelete}
            disabled={editsDisabled}
            onCheckedChange={checked => {
              setConfirmSessionDelete(checked);
            }}
          />
        </SettingsRow>
        <SettingsRow
          title="Send while an agent is working"
          description="Steer sends your message into the running turn. Queue holds it and sends it when the turn ends. While Steering is offered, a second button beside Send offers the other one. Only for agents that support steering."
        >
          <div role="group" aria-label="Send while an agent is working" className="flex gap-1">
            {(['steer', 'queue'] as const).map(value => (
              <Button
                key={value}
                type="button"
                variant={midTurnSend === value ? 'default' : 'outline'}
                aria-pressed={midTurnSend === value}
                disabled={editsDisabled}
                onClick={() => {
                  setMidTurnSend(value);
                }}
              >
                {value === 'steer' ? 'Steer' : 'Queue'}
              </Button>
            ))}
          </div>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="Notifications">
        <SettingsRow title="Notifications" description="Notify you when an agent needs attention.">
          <Switch
            aria-label="Notifications"
            checked={notificationsOn}
            disabled={editsDisabled}
            onCheckedChange={checked => {
              setNotificationsOn(checked);
            }}
          />
        </SettingsRow>
        <SettingsRow
          title="Notification sound"
          description="Play a sound when an agent needs you. With Notifications on, it plays with the notification; with Notifications off, the app plays it."
        >
          <Switch
            aria-label="Notification sound"
            checked={notificationSoundOn}
            disabled={editsDisabled}
            onCheckedChange={checked => {
              setNotificationSoundOn(checked);
            }}
          />
        </SettingsRow>
        <SettingsRow
          title="Only notify when window unfocused"
          description="Suppress notifications and sounds while you are using this window."
        >
          <Switch
            aria-label="Only notify when window unfocused"
            checked={notifyOnlyWhenUnfocused}
            disabled={editsDisabled || (!notificationsOn && !notificationSoundOn)}
            onCheckedChange={checked => {
              setNotifyOnlyWhenUnfocused(checked);
            }}
          />
        </SettingsRow>
        {AsyncResult.getOrElse(notifierSupported, () => 'os') === 'in-app' ? (
          <p className="text-sm text-muted-foreground">
            This host shows notifications inside the editor only; there is no OS notification or sound.
          </p>
        ) : null}
      </SettingsSection>
      <SettingsSection title="System">
        <SettingsRow
          title="Keep computer awake while agents work"
          description={
            keepAwakeSupported
              ? 'Prevents idle sleep while a prompt turn runs. The display can still sleep, and closing the lid still sleeps the computer.'
              : 'Not supported on this platform'
          }
        >
          <Switch
            aria-label="Keep computer awake while agents work"
            checked={keepAwakeSupported && keepAwakeOn}
            disabled={editsDisabled || !keepAwakeSupported}
            onCheckedChange={checked => {
              setKeepAwakeOn(checked);
            }}
          />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="Advanced">
        <SettingsRow title="Developer mode" description="Show developer tools and diagnostic panels.">
          <Switch
            aria-label="Developer mode"
            checked={developerMode}
            disabled={editsDisabled}
            onCheckedChange={checked => {
              setDeveloperMode(checked);
            }}
          />
        </SettingsRow>
        <SettingsRow
          title="Always-hidden globs"
          description="One glob per line. Applied to directory picking and @ mentions even when Show hidden is on. .git is always excluded."
          below={
            <Textarea
              disabled={editsDisabled}
              id="always-hidden-globs"
              aria-label="Always-hidden globs"
              rows={3}
              onBlur={() => {
                setAlwaysHiddenGlobs(alwaysHiddenGlobsText.split('\n'));
                setAlwaysHiddenGlobsDraft(undefined);
              }}
              onChange={event => {
                setAlwaysHiddenGlobsDraft(event.target.value);
              }}
              value={alwaysHiddenGlobsText}
            />
          }
        />
      </SettingsSection>
    </div>
  );
};
