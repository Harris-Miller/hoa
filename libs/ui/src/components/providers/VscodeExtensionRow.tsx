import { cn } from 'cn';
/**
 * Desktop-only "VS Code extension" row for the startup Providers modal and Settings > General: Install / Update,
 * manual steps when VS Code has no CLI. Renders nothing when the feature is unavailable (see `loadVscodeExtensionAvailability`).
 */
import { Check } from 'lucide-react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Spinner } from '#ui/spinner';

import type { VscodeExtensionAvailability } from '../../host/vscodeExtension.ts';
import { ManualInstallSteps } from './ManualInstallSteps.tsx';
import { Notice } from './providerPresentation.tsx';
import { RELOAD_WINDOW_NOTE, useInstallVscodeExtension, useVscodeExtensionAvailability } from './useVscodeExtension.ts';

const describeAvailability = (status: Exclude<VscodeExtensionAvailability, { readonly _tag: 'Hidden' }>): string => {
  const { version } = status.bundled;
  if (status._tag === 'ManualInstall') {
    return `Bundled v${version}`;
  }
  switch (status.state) {
    case 'newer-installed':
      return `v${status.installed ?? ''} installed, bundled v${version} is older`;
    case 'not-installed':
      return `Bundled v${version}, not installed`;
    case 'outdated':
      return `v${status.installed ?? ''} installed, v${version} available`;
    case 'up-to-date':
      return `v${version} installed`;
  }
};

export const VscodeExtensionRow: FC<{ readonly topBorder?: boolean }> = ({ topBorder = true }) => {
  const status = useVscodeExtensionAvailability();
  const { error, install, installed, installing } = useInstallVscodeExtension();

  if (status._tag === 'Hidden') {
    return null;
  }
  const { version } = status.bundled;
  const upToDate = status._tag === 'Ready' && status.state === 'up-to-date';

  return (
    <div className={cn('px-4 py-3', topBorder && 'border-t border-border')}>
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="font-semibold">VS Code extension</div>
          <p className="text-sm text-muted-foreground">
            {installed ? `Installed v${version}. ${RELOAD_WINDOW_NOTE}` : describeAvailability(status)}
          </p>
        </div>
        {status._tag !== 'Ready' ? null : installing ? (
          <Spinner className="size-4" />
        ) : upToDate || installed ? (
          <Check aria-label="Installed" className="size-4 text-success-foreground" role="img" />
        ) : (
          <Button onClick={install} size="sm">
            {status.state === 'outdated'
              ? `Update to v${version}`
              : status.state === 'newer-installed'
                ? `Install v${version}`
                : 'Install'}
          </Button>
        )}
      </div>
      {status._tag === 'ManualInstall' || error !== undefined ? (
        <ManualInstallSteps path={status.bundled.path} />
      ) : null}
      {error === undefined ? null : (
        <Notice className="mt-2.5 whitespace-pre-wrap" severity="error">
          {error}
        </Notice>
      )}
    </div>
  );
};
