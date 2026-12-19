import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { defaultSettings } from '@lib/hoa-home';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';

import { userSettingsAtom } from '../atoms/boundHarnessAtoms.ts';
import { userSettingsEditsDisabled } from '../atoms/userSettings/userSettings.atoms.ts';
import { IconTooltipButton } from './IconTooltipButton.tsx';
import { RestoreDefaultsDialogView } from './RestoreDefaultsDialogView.tsx';

/** Restore-defaults button + confirm dialog shared by host Settings shells. */
export const RestoreUserSettingsDefaultsControl: FC = () => {
  const settingsResult = useAtomValue(userSettingsAtom);
  const setUserSettings = useAtomSet(userSettingsAtom);
  const editsDisabled = userSettingsEditsDisabled(settingsResult);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const openConfirm = () => {
    setConfirmOpen(true);
  };

  return (
    <>
      <div className="hidden md:block">
        <Button disabled={editsDisabled} onClick={openConfirm} size="sm" variant="ghost">
          <RotateCcw aria-hidden />
          Restore defaults
        </Button>
      </div>
      <div className="block md:hidden">
        <IconTooltipButton disabled={editsDisabled} icon={RotateCcw} label="Restore defaults" onClick={openConfirm} />
      </div>
      <RestoreDefaultsDialogView
        onCancel={() => {
          setConfirmOpen(false);
        }}
        onConfirm={() => {
          setUserSettings(defaultSettings);
          setConfirmOpen(false);
        }}
        open={confirmOpen}
      />
    </>
  );
};
