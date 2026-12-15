import { useState } from 'react';

import type { SettingsCategoryId } from '../settings/settingsCategories.ts';
import { SettingsShell } from './SettingsShell.tsx';

const meta = { title: 'Settings/Shell' };
export default meta;

export const CommonStates = () => {
  const [category, setCategory] = useState<SettingsCategoryId>('general');
  return (
    <div className="h-[400px]">
      <SettingsShell
        category={category}
        onSelectCategory={setCategory}
        onBack={() => {
          setCategory('general');
        }}
      >
        <p>Settings content for {category}.</p>
      </SettingsShell>
    </div>
  );
};
