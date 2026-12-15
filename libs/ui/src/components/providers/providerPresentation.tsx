/** Pure presentation for providers (no atoms): status dot, command snippet, help body, notices. */
import { PROVIDER_RUNTIME_DIRNAME, providerDisplayPath } from '@lib/hoa-home';
import { cn } from 'cn';
import { CircleAlert, Copy, TriangleAlert } from 'lucide-react';
import type { FC, ReactElement, ReactNode } from 'react';

import { Alert, AlertAction, AlertDescription } from '#ui/shadcn/alert';
import { Button } from '#ui/shadcn/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/shadcn/tooltip';

import { overallStatus, PROVIDER_META, STATUS_META } from '../../host/providerView.ts';
import type { ProviderView, StatusTone } from '../../host/providerView.ts';
import { writeTextToClipboard } from '../../host/writeTextToClipboard.ts';
import { hostRunPromise } from '../../hostRuntime.ts';

export const Mono: FC<{ readonly children: ReactNode }> = ({ children }) => (
  <span className="font-mono text-xs text-muted-foreground">{children}</span>
);

const NOTICE = {
  error: { Icon: CircleAlert, variant: 'destructive' },
  warning: { Icon: TriangleAlert, variant: 'default' },
} as const;

/** Inline notice: `destructive` alert for errors, the default alert for warnings, each with its icon. */
export const Notice: FC<{
  readonly action?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
  readonly severity: keyof typeof NOTICE;
}> = ({ action, children, className, severity }) => {
  const { Icon, variant } = NOTICE[severity];
  return (
    <Alert className={className} variant={variant}>
      <Icon />
      <AlertDescription>{children}</AlertDescription>
      {action === undefined ? null : <AlertAction>{action}</AlertAction>}
    </Alert>
  );
};

/** Tone to text color, through the shadcn theme bridge (it has no success, warning or info tokens). */
export const toneTextClass = (tone: StatusTone): string => {
  switch (tone) {
    case 'error':
      return 'text-destructive';
    case 'info':
      return 'text-primary';
    case 'neutral':
      return 'text-muted-foreground';
    case 'success':
      return 'text-foreground';
    case 'warning':
      return 'text-destructive/70';
  }
};

const toneDotClass = (tone: StatusTone): string => {
  switch (tone) {
    case 'error':
      return 'bg-destructive';
    case 'info':
      return 'bg-primary/60';
    case 'neutral':
      return 'bg-muted-foreground/50';
    case 'success':
      return 'bg-primary';
    case 'warning':
      return 'bg-destructive/60';
  }
};

export const StatusDot: FC<{ readonly provider: ProviderView; readonly size?: number }> = ({ provider, size = 8 }) => {
  const { label, tone } = STATUS_META[overallStatus(provider)];
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        className={cn('shrink-0 rounded-full', toneDotClass(tone))}
        render={<span role="img" />}
        style={{ height: size, width: size }}
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
};

export const CommandSnippet: FC<{ readonly command: string; readonly label?: string }> = ({ command, label }) => (
  <div className="flex items-center gap-2 rounded-md bg-muted py-1 pr-1 pl-3">
    {label === undefined ? null : <span className="min-w-24 shrink-0 text-xs text-muted-foreground">{label}</span>}
    <code className="flex-1 font-mono text-xs [overflow-wrap:anywhere]">{command}</code>
    <Button
      aria-label="Copy command"
      onClick={() => {
        hostRunPromise(writeTextToClipboard(command)).catch(() => undefined);
      }}
      size="icon-sm"
      variant="ghost"
    >
      <Copy />
    </Button>
  </div>
);

/** "How to fix" body for whatever currently blocks the provider. Empty when ready. */
export const ProviderHelp = ({
  dense,
  provider,
}: {
  readonly dense?: boolean;
  readonly provider: ProviderView;
}): ReactElement | null => {
  const status = overallStatus(provider);
  const meta = PROVIDER_META[provider.id];
  const gap = dense === true ? 'gap-1.5' : 'gap-2';

  switch (status) {
    case 'cli-missing':
      return (
        <div className={cn('flex flex-col', gap)}>
          <p className="text-sm text-muted-foreground">
            <code className="font-mono">{meta.cliName}</code> was not found on your PATH. Install it, then Recheck.
          </p>
          {meta.cliInstall.map(hint => (
            <CommandSnippet command={hint.command} key={hint.label} label={hint.label} />
          ))}
        </div>
      );
    case 'download-failed': {
      if (provider.runtime?.job._tag !== 'Failed') {
        return null;
      }
      const { detail, message } = provider.runtime.job;
      return (
        <Notice
          action={
            <Button
              aria-label="Copy error"
              onClick={() => {
                hostRunPromise(writeTextToClipboard(detail)).catch(() => undefined);
              }}
              size="icon-sm"
              variant="ghost"
            >
              <Copy />
            </Button>
          }
          severity="error"
        >
          {message}
          <pre className="mt-1 font-mono text-xs whitespace-pre-wrap">{detail}</pre>
        </Notice>
      );
    }
    case 'error':
      return <Notice severity="error">{provider.harnessError}</Notice>;
    case 'not-signed-in':
    case 'signing-in':
      if (meta.signIn._tag === 'InApp') {
        return (
          <p className="text-sm text-muted-foreground">
            {status === 'signing-in'
              ? 'Waiting for Google sign-in. A browser window should have opened.'
              : meta.signIn.hint}
          </p>
        );
      }
      return (
        <div className={cn('flex flex-col', gap)}>
          <p className="text-sm text-muted-foreground">{meta.signIn.hint} Then Recheck.</p>
          <CommandSnippet command={meta.signIn.command} />
        </div>
      );
    case 'needs-runtime':
      return (
        <p className="text-sm text-muted-foreground">
          {meta.runtime?._tag === 'npm'
            ? `Downloads ${meta.runtime.package} (latest) with npm into ${providerDisplayPath(provider.id, PROVIDER_RUNTIME_DIRNAME)}/.`
            : `Downloads agy_acp_server (latest from the ACP registry, sha256-verified) into ${providerDisplayPath(provider.id, PROVIDER_RUNTIME_DIRNAME)}/.`}
        </p>
      );
    case 'checking':
    case 'disabled':
    case 'downloading':
    case 'ready':
    case 'switching':
      return null;
  }
};
