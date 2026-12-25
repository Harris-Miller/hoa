import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
/** Dumb view of the Updates indicator: icon button beside the Settings gear, and the popover listing pending updates. */
import { CircleArrowUp, CircleCheck, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '#ui/popover';
import { Separator } from '#ui/separator';
import { Spinner } from '#ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

import { AgentLaunchTargetIcon } from '../AgentLaunchTargetIcon.tsx';

/** One pending update, already resolved to display text and the action it offers. */
export type UpdateRowView = {
  readonly action: { readonly label: string; readonly onClick: () => void; readonly primary: boolean } | undefined;
  /** Shown instead of the action while a download or install is in flight. */
  readonly busyLabel: string | undefined;
  readonly error: string | undefined;
  readonly key: string;
  /** Provider rows show its icon; the App row shows the update arrow. */
  readonly launchTarget: AgentLaunchTarget | undefined;
  readonly title: string;
  readonly versionText: string | undefined;
};

export const UpdatesIndicatorView: FC<{
  readonly checking: boolean;
  readonly count: number;
  readonly failedProviderLabels: readonly string[];
  readonly onCheck: () => void;
  readonly onOpenProviders: () => void;
  readonly rows: readonly UpdateRowView[];
  readonly tooltip: string;
  readonly warn: boolean;
}> = ({ checking, count, failedProviderLabels, onCheck, onOpenProviders, rows, tooltip, warn }) => {
  const [open, setOpen] = useState(false);
  const hasUpdates = count > 0;
  const Icon = hasUpdates ? CircleArrowUp : CircleCheck;
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button aria-label="Updates" className="relative" size="icon-sm" variant="ghost">
                  <Icon aria-hidden className={hasUpdates ? 'text-primary' : 'text-muted-foreground'} />
                  {hasUpdates || warn ? (
                    <span
                      className={`absolute -top-1 -end-1 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-4 ${warn ? 'bg-warning text-background' : 'bg-primary text-primary-foreground'}`}
                    >
                      {warn ? '!' : count}
                    </span>
                  ) : null}
                </Button>
              }
            />
          }
        />
        <TooltipContent>{tooltip}</TooltipContent>
      </Tooltip>
      <PopoverContent align="start" className="w-[340px] gap-0 p-0" side="top">
        <div className="flex items-center justify-between px-4 py-2.5">
          <span className="text-sm font-semibold">Updates</span>
          <Button aria-label="Check for updates" disabled={checking} onClick={onCheck} size="icon-sm" variant="ghost">
            {checking ? <Spinner aria-label="Checking for updates" /> : <RefreshCw aria-hidden />}
          </Button>
        </div>
        <Separator />
        {failedProviderLabels.map(label => (
          <p className="text-warning px-4 pt-2.5 text-sm" key={label}>
            Could not check for the latest {label} version.
          </p>
        ))}
        {rows.length > 0 ? (
          rows.map(row => (
            <div className="flex items-center gap-3 px-4 py-2.5" key={row.key}>
              <div className="flex w-5 shrink-0 justify-center">
                {row.launchTarget === undefined ? (
                  <CircleArrowUp aria-hidden className="text-primary size-4" />
                ) : (
                  <AgentLaunchTargetIcon launchTarget={row.launchTarget} size={20} />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{row.title}</div>
                {row.error === undefined ? null : <div className="text-warning text-xs">{row.error}</div>}
                {row.versionText === undefined ? null : (
                  <div className="text-muted-foreground text-xs">{row.versionText}</div>
                )}
              </div>
              {row.busyLabel === undefined ? (
                row.action === undefined ? null : (
                  <Button onClick={row.action.onClick} size="sm" variant={row.action.primary ? 'default' : 'outline'}>
                    {row.action.label}
                  </Button>
                )
              ) : (
                <div className="text-muted-foreground flex items-center gap-2 text-xs">
                  <Spinner aria-label={row.busyLabel} className="size-3.5" />
                  <span>{row.busyLabel}</span>
                </div>
              )}
            </div>
          ))
        ) : (
          <p className="text-muted-foreground px-4 py-4 text-sm">Everything is up to date.</p>
        )}
        <Separator />
        <div className="p-1">
          <Button
            className="justify-start"
            onClick={() => {
              setOpen(false);
              onOpenProviders();
            }}
            size="sm"
            variant="ghost"
          >
            Open Providers settings
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
};
