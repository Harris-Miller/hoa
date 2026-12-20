import { lazy, Suspense } from 'react';
import type { FC } from 'react';

import type { SettingsCategoryId } from '../settings/settingsCategories.ts';

const AboutSettingsPane = lazy(() =>
  import('./AboutSettingsPane.tsx').then(module => ({ default: module.AboutSettingsPane })),
);
const AppearanceSettingsPane = lazy(() =>
  import('./AppearanceSettingsPane.tsx').then(module => ({ default: module.AppearanceSettingsPane })),
);
const GeneralSettingsPane = lazy(() =>
  import('./GeneralSettingsPane.tsx').then(module => ({ default: module.GeneralSettingsPane })),
);
const HandoffsSettingsPane = lazy(() =>
  import('./HandoffsSettingsPane.tsx').then(module => ({ default: module.HandoffsSettingsPane })),
);
const ProvidersSettingsPane = lazy(() =>
  import('./providers/ProvidersSettingsPane.tsx').then(module => ({ default: module.ProvidersSettingsPane })),
);
const WorkstreamsSettingsPane = lazy(() =>
  import('./WorkstreamsSettingsPane.tsx').then(module => ({ default: module.WorkstreamsSettingsPane })),
);

/** Shared Settings category pane body (host shells supply chrome). */
export const SettingsCategoryContent: FC<{ readonly category: SettingsCategoryId }> = ({ category }) => {
  if (category === 'about') {
    return (
      <Suspense fallback={null}>
        <AboutSettingsPane />
      </Suspense>
    );
  }
  if (category === 'appearance') {
    return (
      <Suspense fallback={null}>
        <AppearanceSettingsPane />
      </Suspense>
    );
  }
  if (category === 'general') {
    return (
      <Suspense fallback={null}>
        <GeneralSettingsPane />
      </Suspense>
    );
  }
  if (category === 'handoffs') {
    return (
      <Suspense fallback={null}>
        <HandoffsSettingsPane />
      </Suspense>
    );
  }
  if (category === 'providers') {
    return (
      <Suspense fallback={null}>
        <ProvidersSettingsPane />
      </Suspense>
    );
  }
  if (category === 'workstreams') {
    return (
      <Suspense fallback={null}>
        <WorkstreamsSettingsPane />
      </Suspense>
    );
  }
  return (
    <>
      <h2 className="text-xl font-medium">Coming soon</h2>
      <p className="mt-2 mb-0 text-sm text-muted-foreground">
        Placeholder category <code>{category}</code> — reserved for growth.
      </p>
    </>
  );
};
