import { PROVIDER_META } from '@lib/orchestration/harness/providerView';
/** Updates indicator: icon button beside the Settings gear; popover lists pending Provider/App updates with actions. */
import type { FC } from 'react';

import { isBusyPhase, updateRows, updatesSummary } from '../../host/updatesView.ts';
import type { AppUpdateView, UpdateRow } from '../../host/updatesView.ts';
import { useCheckProviderUpdates } from '../providers/useCheckProviderUpdates.ts';
import { useProviderControls } from '../providers/useProviderControls.tsx';
import type { ProviderRequest } from '../providers/useProviderControls.tsx';
import { UpdatesIndicatorView } from './UpdatesIndicatorView.tsx';
import type { UpdateRowView } from './UpdatesIndicatorView.tsx';

/** Desktop-only: the App update state and its actions. Omitted in VS Code. */
export type AppUpdateControls = {
  readonly onCheck: () => void;
  readonly onDownload: () => void;
  readonly onInstall: () => void;
  /** Re-run a failed App update (check, then download). */
  readonly onRetry: () => void;
  readonly state: AppUpdateView;
};

/** The one button a row offers: its label and what it does. */
const rowAction = (
  row: UpdateRow,
  app: AppUpdateControls | undefined,
  request: ProviderRequest,
): { readonly label: string; readonly run: () => void } => {
  const ready = row.phase === 'ready';
  if (row.kind === 'provider') {
    return ready
      ? {
          label: `Install v${row.version}`,
          run: () => {
            request({ kind: 'install' }, row.id);
          },
        }
      : {
          label: `Download v${row.version}`,
          run: () => {
            request({ kind: 'download' }, row.id);
          },
        };
  }
  if (row.phase === 'failed') {
    return { label: 'Retry', run: () => app?.onRetry() };
  }
  return ready
    ? { label: 'Restart', run: () => app?.onInstall() }
    : { label: `Download v${row.version}`, run: () => app?.onDownload() };
};

const rowView = (row: UpdateRow, app: AppUpdateControls | undefined, request: ProviderRequest): UpdateRowView => {
  const { label, run } = rowAction(row, app, request);
  let versionText: string | undefined;
  if (row.version !== undefined) {
    versionText =
      row.kind === 'provider' && row.from !== undefined ? `v${row.from} → v${row.version}` : `v${row.version}`;
  }
  return {
    action: { label, onClick: run, primary: row.phase === 'ready' },
    busyLabel: isBusyPhase(row.phase)
      ? `${row.phase === 'downloading' ? 'Downloading' : 'Installing'}${row.version === undefined ? '' : ` v${row.version}`}…`
      : undefined,
    error: row.error === undefined ? undefined : `${row.kind === 'app' ? 'Update failed: ' : ''}${row.error}`,
    key: row.kind === 'app' ? 'app' : row.id,
    launchTarget: row.kind === 'provider' ? row.id : undefined,
    title: row.kind === 'provider' ? PROVIDER_META[row.id].label : 'HOA (app)',
    versionText,
  };
};

export const UpdatesIndicator: FC<{
  readonly app?: AppUpdateControls;
  readonly onOpenProviders: () => void;
}> = ({ app, onOpenProviders }) => {
  const { dialog, providers, request } = useProviderControls();
  const checkProviders = useCheckProviderUpdates();
  const rows = updateRows(providers, app?.state);
  const { appFailed, count, failedProviders } = updatesSummary(rows, providers);
  const hasUpdates = count > 0;
  const warn = !hasUpdates && (appFailed || failedProviders.length > 0);
  const checking = app?.state._tag === 'Checking' || providers.some(p => p.runtime?.latest._tag === 'Checking');
  let tooltip = 'Up to date';
  if (hasUpdates) {
    tooltip = `${count} ${count === 1 ? 'update' : 'updates'} available`;
  } else if (appFailed) {
    tooltip = 'Update failed';
  } else if (failedProviders.length > 0) {
    tooltip = 'Update check failed';
  }

  return (
    <>
      <UpdatesIndicatorView
        checking={checking}
        count={count}
        failedProviderLabels={failedProviders.map(p => PROVIDER_META[p.id].label)}
        onCheck={() => {
          checkProviders().catch(() => undefined);
          app?.onCheck();
        }}
        onOpenProviders={onOpenProviders}
        rows={rows.map(row => rowView(row, app, request))}
        tooltip={tooltip}
        warn={warn}
      />
      {dialog}
    </>
  );
};
