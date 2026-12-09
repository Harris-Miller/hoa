import type { FC } from 'react';

import { VscodeExtensionRow } from './providers/VscodeExtensionRow.tsx';
import { useVscodeExtensionAvailability } from './providers/vscodeExtensionShared.tsx';
import { SettingsSection } from './SettingsSection.tsx';

/** Settings → General: its own section; renders nothing when the extension is unavailable on this host. */
export const VscodeExtensionSettingsSection: FC = () =>
  useVscodeExtensionAvailability()._tag === 'Hidden' ? null : (
    <SettingsSection title="VS Code">
      <VscodeExtensionRow topBorder={false} />
    </SettingsSection>
  );
