/** Settings > Providers: master-detail (rail of providers, sectioned detail). */
import { useAtom } from '@effect/atom-react';
import { Check, CircleAlert, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { FC, ReactNode } from 'react';

import { Alert, AlertDescription } from '#ui/shadcn/alert';
import { Button } from '#ui/shadcn/button';
import { Checkbox } from '#ui/shadcn/checkbox';
import { Spinner } from '#ui/shadcn/spinner';

import { showProvidersOnStartupAtom } from '../../atoms/boundHarnessAtoms.ts';
import type { AgentLaunchTarget } from '../../host/agentLaunchTarget.ts';
import {
  activeVersionLabel,
  isRuntimeJobIdle,
  overallStatus,
  PROVIDER_META,
  readyToInstallVersion,
  runtimeDirLabel,
  STATUS_META,
  statusHeadline,
} from '../../host/providerView.ts';
import type { ProviderView } from '../../host/providerView.ts';
import { AgentLaunchTargetIcon } from '../AgentLaunchTargetIcon.tsx';
import {
  SettingsGroup as Group,
  SettingsRow as Row,
  SettingsSectionTitle as SectionTitle,
} from '../SettingsSection.tsx';
import { ProviderModelsSection } from './ProviderModelsSection.tsx';
import { ProviderSkillsSection } from './ProviderSkillsSection.tsx';
import {
  ProviderEnabledSwitch,
  ProviderHelp,
  ProviderPrimaryAction,
  StatusDot,
  toneTextClass,
  useProviderControls,
} from './providerUi.tsx';
import type { ProviderRequest } from './providerUi.tsx';

const Mono: FC<{ readonly children: ReactNode }> = ({ children }) => (
  <span className="font-mono text-xs text-muted-foreground">{children}</span>
);

/** Rail item: icon, name + active version, status headline. */
const ProviderItem: FC<{ readonly provider: ProviderView }> = ({ provider }) => {
  const { tone } = STATUS_META[overallStatus(provider)];
  const version = activeVersionLabel(provider);
  return (
    <div className={`flex min-w-0 items-start gap-3 ${provider.enabled ? '' : 'opacity-55'}`}>
      <div className="pt-0.5">
        <AgentLaunchTargetIcon launchTarget={provider.id} size={20} />
      </div>
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-sm font-semibold">{PROVIDER_META[provider.id].label}</span>
          {version === undefined ? null : <Mono>{version}</Mono>}
        </div>
        <div
          className={`text-xs ${tone === 'success' || tone === 'neutral' ? 'text-muted-foreground' : toneTextClass(tone)}`}
        >
          {statusHeadline(provider)}
        </div>
      </div>
    </div>
  );
};

const Progress: FC<{ readonly label: string }> = ({ label }) => (
  <div className="flex items-center gap-2 text-sm">
    <Spinner />
    {label}
  </div>
);

/** Inline notice: `destructive` for errors, the default alert (with a warning icon) for warnings. */
const Notice: FC<{ readonly children: ReactNode; readonly severity: 'error' | 'warning' }> = ({
  children,
  severity,
}) => (
  <Alert variant={severity === 'error' ? 'destructive' : 'default'}>
    {severity === 'error' ? <CircleAlert /> : <TriangleAlert />}
    <AlertDescription className={severity === 'error' ? 'text-destructive/90' : undefined}>{children}</AlertDescription>
  </Alert>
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
              className={`flex w-full items-center justify-between gap-2 border-b border-border pr-4 ${provider.id === selected ? 'bg-muted' : ''}`}
              key={provider.id}
            >
              <button
                aria-current={provider.id === selected ? 'true' : undefined}
                className="min-w-0 flex-1 cursor-pointer py-3.5 pl-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-inset"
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
          <div className="flex items-center gap-2 p-4 text-sm">
            <Checkbox
              checked={showOnStartup}
              aria-labelledby="providers-show-on-startup"
              onCheckedChange={checked => {
                setShowOnStartup(checked);
              }}
            />
            <span id="providers-show-on-startup">Show Providers on startup</span>
          </div>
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

export { ProviderItem };
