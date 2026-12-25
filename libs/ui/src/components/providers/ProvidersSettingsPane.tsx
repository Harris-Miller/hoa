/** Settings > Providers: master-detail (rail of providers, sectioned detail). */
import { useAtom } from '@effect/atom-react';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import {
  isRuntimeJobIdle,
  overallStatus,
  PROVIDER_META,
  readyToInstallVersion,
  runtimeDirLabel,
  STATUS_META,
  statusHeadline,
} from '@lib/orchestration/harness/providerView';
import type { ProviderView } from '@lib/orchestration/harness/providerView';
import { cn } from 'cn';
import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Checkbox } from '#ui/checkbox';
import { Label } from '#ui/label';
import { Spinner } from '#ui/spinner';

import { showProvidersOnStartupAtom } from '../../atoms/boundHarnessAtoms.ts';
import {
  SettingsGroup as Group,
  SettingsRow as Row,
  SettingsSectionTitle as SectionTitle,
} from '../SettingsSection.tsx';
import { ProviderItem } from './ProviderItem.tsx';
import { ProviderModelsSection } from './ProviderModelsSection.tsx';
import { Mono, Notice, ProviderHelp, StatusDot } from './providerPresentation.tsx';
import { ProviderSkillsSection } from './ProviderSkillsSection.tsx';
import { ProviderEnabledSwitch, ProviderPrimaryAction } from './providerUi.tsx';
import { useProviderControls } from './useProviderControls.tsx';
import type { ProviderRequest } from './useProviderControls.tsx';

const Progress: FC<{ readonly label: string }> = ({ label }) => (
  <div className="flex items-center gap-2 text-sm">
    <Spinner aria-hidden="true" />
    {label}
  </div>
);

/** Check for latest / Download / Install, with an indeterminate spinner while a job runs. */
const UpdateControl: FC<{ readonly provider: ProviderView; readonly request: ProviderRequest }> = ({
  provider,
  request,
}) => {
  const { runtime } = provider;
  if (runtime === undefined) {
    return null;
  }
  const { job, latest } = runtime;
  if (job._tag === 'Downloading') {
    return <Progress label={`Downloading v${job.version}…`} />;
  }
  if (job._tag === 'Installing') {
    return <Progress label={`Installing v${job.version}…`} />;
  }
  if (job._tag === 'Removing') {
    return <Progress label="Removing…" />;
  }
  const ready = readyToInstallVersion(provider);
  if (ready !== undefined) {
    return (
      <Button
        onClick={() => {
          request({ kind: 'install' }, provider.id);
        }}
        size="sm"
      >
        Install v{ready}
      </Button>
    );
  }
  switch (latest._tag) {
    case 'Checking':
      return <Progress label="Checking…" />;
    case 'UpToDate':
      return (
        <div className="flex items-center gap-1 text-sm">
          <Check className="size-4" />
          Up to date
        </div>
      );
    case 'Available':
      return (
        <Button
          onClick={() => {
            request({ kind: 'download' }, provider.id);
          }}
          size="sm"
        >
          Download v{latest.version}
        </Button>
      );
    case 'Failed':
    case 'Idle':
      return (
        <Button
          onClick={() => {
            request({ kind: 'checkLatest' }, provider.id);
          }}
          size="sm"
          variant="outline"
        >
          Check for latest
        </Button>
      );
  }
};

const ProviderDetail: FC<{ readonly provider: ProviderView; readonly request: ProviderRequest }> = ({
  provider,
  request,
}) => {
  const meta = PROVIDER_META[provider.id];
  const status = overallStatus(provider);
  const { runtime } = provider;
  const busy = runtime !== undefined && !isRuntimeJobIdle(runtime.job);

  return (
    <>
      <Group>
        <Row
          below={<ProviderHelp provider={provider} />}
          description={statusHeadline(provider)}
          title={
            <span className="flex items-center gap-2">
              <StatusDot provider={provider} />
              {STATUS_META[status].label}
            </span>
          }
        >
          <ProviderPrimaryAction provider={provider} request={request} />
        </Row>
      </Group>

      <SectionTitle>Requirements</SectionTitle>
      <Group>
        {meta.cliName === undefined ? null : (
          <Row
            description={
              provider.cli._tag === 'Found' ? <Mono>{provider.cli.path}</Mono> : `${meta.cliName} not found on PATH`
            }
            title={`${meta.cliName} CLI`}
          >
            <Button
              disabled={busy}
              onClick={() => {
                request({ kind: 'recheck' }, provider.id);
              }}
              size="sm"
              variant="outline"
            >
              Recheck
            </Button>
          </Row>
        )}
        {runtime === undefined ? null : (
          <>
            <Row
              below={
                runtime.documentError === undefined ? null : (
                  <Notice severity="error">Provider state is unreadable: {runtime.documentError}</Notice>
                )
              }
              description={
                runtime.active === undefined ? (
                  'No runtime downloaded'
                ) : (
                  <Mono>{runtimeDirLabel(provider.id, runtime.active)}</Mono>
                )
              }
              title={`Runtime${runtime.active === undefined ? '' : ` v${runtime.active}`}`}
            >
              <UpdateControl provider={provider} request={request} />
            </Row>
            {runtime.latest._tag === 'Failed' ? (
              <div className="px-4 py-3">
                <Notice severity="warning">Could not check for the latest version: {runtime.latest.message}</Notice>
              </div>
            ) : null}
            {runtime.job._tag === 'Failed' && runtime.active !== undefined ? (
              <div className="px-4 py-3">
                <Notice severity="error">{runtime.job.message}</Notice>
              </div>
            ) : null}
            {runtime.cleanupFailures.length > 0 ? (
              <div className="px-4 py-3">
                <Notice severity="warning">
                  Could not delete {runtime.cleanupFailures.map(failure => `v${failure.version}`).join(', ')}; it will
                  be retried at startup.
                </Notice>
              </div>
            ) : null}
            {runtime.active === undefined ? null : (
              <Row
                description="Deletes all downloaded runtimes. Credentials and your enable preference are kept."
                title="Remove runtime"
              >
                <Button
                  disabled={busy}
                  onClick={() => {
                    request({ kind: 'remove' }, provider.id);
                  }}
                  size="sm"
                  variant="destructive"
                >
                  Remove
                </Button>
              </Row>
            )}
          </>
        )}
      </Group>

      <ProviderModelsSection launchTarget={provider.id} />
    </>
  );
};

export const ProvidersSettingsPane: FC = () => {
  const { dialog, providers, request } = useProviderControls();
  const [selected, setSelected] = useState<AgentLaunchTarget>('claude-agent-acp');
  const [showOnStartup, setShowOnStartup] = useAtom(showProvidersOnStartupAtom);
  const selectedProvider = providers.find(provider => provider.id === selected) ?? providers[0];
  const activeTargets = useMemo(
    () => providers.filter(provider => provider.enabled).map(provider => provider.id),
    [providers],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-h-120 flex-col overflow-hidden rounded-lg border border-solid border-border lg:flex-row">
        <div className="w-full shrink-0 overflow-auto border-b border-border lg:w-60 lg:border-r lg:border-b-0">
          {providers.map(provider => (
            <div
              className={cn(
                'flex w-full items-center justify-between gap-2 border-b border-border pr-4',
                provider.id === selected && 'bg-muted',
              )}
              key={provider.id}
            >
              <button
                aria-current={provider.id === selected ? 'true' : undefined}
                className="min-w-0 flex-1 cursor-pointer appearance-none border-0 bg-transparent py-3.5 pl-4 text-left text-inherit outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-inset"
                onClick={() => {
                  setSelected(provider.id);
                }}
                type="button"
              >
                <ProviderItem provider={provider} />
              </button>
              <ProviderEnabledSwitch provider={provider} request={request} />
            </div>
          ))}
          <Label className="cursor-pointer p-4 text-sm" htmlFor="providers-show-on-startup">
            <Checkbox
              checked={showOnStartup}
              id="providers-show-on-startup"
              onCheckedChange={checked => {
                setShowOnStartup(checked);
              }}
            />
            Show Providers on startup
          </Label>
        </div>
        <div className="min-w-0 flex-1 overflow-auto p-6">
          <ProviderDetail key={selectedProvider.id} provider={selectedProvider} request={request} />
        </div>
      </div>
      <ProviderSkillsSection activeTargets={activeTargets} />
      {dialog}
    </div>
  );
};
