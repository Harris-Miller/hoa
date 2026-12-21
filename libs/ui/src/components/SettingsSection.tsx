import type { FC, ReactNode } from 'react';

export const SettingsSectionTitle: FC<{ readonly children: ReactNode }> = ({ children }) => (
  <h2 className="mt-6 mb-2 px-2 text-base font-semibold text-foreground">{children}</h2>
);

export const SettingsGroup: FC<{ readonly children: ReactNode }> = ({ children }) => (
  <div className="divide-y divide-border rounded-lg border border-solid border-border">{children}</div>
);

export const SettingsRow: FC<{
  readonly below?: ReactNode;
  readonly children?: ReactNode;
  readonly description: ReactNode;
  readonly title: ReactNode;
}> = ({ below, children, description, title }) => (
  <div className="px-4 py-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <div className="text-sm font-medium">{title}</div>
        <div className="text-xs leading-normal text-muted-foreground">{description}</div>
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
    {below == null ? null : <div className="mt-3">{below}</div>}
  </div>
);

export const SettingsSection: FC<{ readonly title: string; readonly children: ReactNode }> = ({ title, children }) => (
  <section className="first:[&>h2]:mt-0">
    <SettingsSectionTitle>{title}</SettingsSectionTitle>
    <SettingsGroup>{children}</SettingsGroup>
  </section>
);
