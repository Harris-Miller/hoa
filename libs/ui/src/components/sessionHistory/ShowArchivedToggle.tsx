import { useAtom } from '@effect/atom-react';
import { Archive } from 'lucide-react';
import type { FC } from 'react';

import { showArchivedSettingAtom } from '../../atoms/boundHarnessAtoms.ts';
import { HeaderToggleButton } from './HeaderToggleButton.tsx';

/** Session History header toggle for the Show archived User setting. */
export const ShowArchivedToggle: FC = () => {
  const [showArchived, setShowArchived] = useAtom(showArchivedSettingAtom);
  return (
    <HeaderToggleButton
      icon={Archive}
      label="Show archived"
      onPressedChange={setShowArchived}
      pressed={showArchived}
      tooltip={showArchived ? 'Hide archived' : 'Show archived'}
    />
  );
};
