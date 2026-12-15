import type { FC } from 'react';

import { Button } from '#ui/shadcn-io/button';

import { SettingsRow, SettingsSection } from './SettingsSection.tsx';
import { useOpenExternalUrl } from './useOpenExternalUrl.ts';

export const GITHUB_REPO_URL = 'https://github.com/Harris-Miller/hoa';

/** Settings → About: project links. */
export const AboutSettingsPane: FC = () => {
  const { error, open } = useOpenExternalUrl(GITHUB_REPO_URL);

  return (
    <SettingsSection title="About">
      <SettingsRow
        below={
          error === undefined ? null : (
            <div role="alert" className="text-destructive">
              {error}
            </div>
          )
        }
        description="Source code, issues, and releases."
        title="GitHub"
      >
        <Button
          onClick={() => {
            open().catch(() => undefined);
          }}
          variant="outline"
        >
          View on GitHub
        </Button>
      </SettingsRow>
    </SettingsSection>
  );
};
