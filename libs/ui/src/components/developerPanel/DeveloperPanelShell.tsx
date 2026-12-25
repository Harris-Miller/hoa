import { RegistryContext, useAtomValue } from '@effect/atom-react';
import type { SessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { agentLaunchTargetLabel, MOUNTED_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import type { RpcWireEntry } from '@lib/orchestration/harness/backendHarness';
import { applyRpcWirePage, rpcWireLogAtom } from '@lib/orchestration/harness/rpcWireLog';
import { cn } from 'cn';
import { Effect, Fiber } from 'effect';
import { X } from 'lucide-react';
import { useContext, useEffect, useMemo, useState } from 'react';
import type { FC, ReactNode } from 'react';

import { Button } from '#ui/button';
import { Label } from '#ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#ui/select';
import { Switch } from '#ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#ui/tabs';

import { exportedAtomName } from '../../atoms/atomNames.ts';
import { allRpcWireCallsAtom, selectedSessionIdAtom } from '../../atoms/backendState.atoms.ts';
import { hubControlAtom, hubSessionModeAtom } from '../../host/hubControl.ts';
import { writeTextToClipboard } from '../../host/writeTextToClipboard.ts';
import { hostRunFork, hostRunPromise } from '../../hostRuntime.ts';
import { AtomsTab } from './AtomsTab.tsx';
import { ComposerTab } from './ComposerTab.tsx';
import { DiagnosticEntry, DiagnosticPre } from './DiagnosticEntry.tsx';
import { ElicitationPlaygroundTab } from './ElicitationPlaygroundTab.tsx';
import { FsMentionListingTab } from './FsMentionListingTab.tsx';
import { HubTab } from './HubTab.tsx';
import { PanelHeader } from './PanelHeader.tsx';
import { ProviderStateView } from './ProviderStateView.tsx';
import {
  cascadedTags,
  cascadedWireIds,
  classifyRpcWireLog,
  coerceToAvailable,
  filterClassifiedRpcWireEntries,
  mergeClassifiedRpcWireLogs,
  resolveSessionFilter,
  RPC_WIRE_FILTER_ALL,
  sessionKeysForLaunchTarget,
} from './rpcWireLogFilter.ts';
import type { RpcWireLaunchTargetFilter } from './rpcWireLogFilter.ts';
import { SessionStateView } from './SessionStateView.tsx';
import { CLOSE_DEVELOPER_PANEL_LABEL } from './ToggleDeveloperPanelButton.tsx';

export type DeveloperPanelExtraTab = {
  readonly content: ReactNode;
  readonly id: string;
  readonly label: string;
};

type DeveloperPanelTab = string;

const rpcWireEntryClipboardText = (entry: RpcWireEntry, launchTarget: AgentLaunchTarget): string =>
  JSON.stringify({ direction: entry.direction, launchTarget, message: entry.message }, null, 2);

/** Labelled single-select filter: an "All" entry (the sentinel value) followed by `options`. */
const FilterSelect: FC<{
  readonly disabled?: boolean;
  readonly id: string;
  readonly label: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly { readonly label: string; readonly value: string }[];
  readonly value: string;
  readonly width: string;
}> = ({ disabled = false, id, label, onChange, options, value, width }) => (
  <div className="flex items-center gap-2">
    <Label id={id}>{label}</Label>
    <Select
      disabled={disabled}
      items={[{ label: 'All', value: RPC_WIRE_FILTER_ALL }, ...options]}
      onValueChange={next => {
        if (next !== null) {
          onChange(next);
        }
      }}
      value={value}
    >
      <SelectTrigger aria-labelledby={id} className={width} size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={RPC_WIRE_FILTER_ALL}>All</SelectItem>
        {options.map(option => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </div>
);

const RpcWireLogBody: FC<{
  readonly onCopyError: (error: unknown) => void;
}> = ({ onCopyError }) => {
  const activeSessionId = useAtomValue(selectedSessionIdAtom);
  const wireLogs = useAtomValue(allRpcWireCallsAtom);
  const registry = useContext(RegistryContext);
  const hub = useAtomValue(hubControlAtom);
  const remote = useAtomValue(hubSessionModeAtom);
  useEffect(() => {
    if (!remote || hub === undefined) return undefined;
    const read = (launchTarget: AgentLaunchTarget) =>
      Effect.gen(function* () {
        const entries = registry.get(rpcWireLogAtom(launchTarget));
        let offset = entries.length;
        let lastId = entries.at(-1)?.id;
        while (true) {
          const result = yield* hub.command({
            op: 'getRpcLog',
            input: { launchTarget, offset, ...(lastId === undefined ? {} : { fromId: lastId }) },
          });
          const page = result?.rpcLog;
          if (page === undefined || registry.get(hubControlAtom) !== hub) return;
          if (page.offset !== offset || page.entries.length > 0) {
            applyRpcWirePage(registry, launchTarget, page.offset, page.entries);
          }
          if (!page.hasMore || page.entries.length === 0) return;
          offset = page.offset + page.entries.length;
          lastId = page.entries.at(-1)?.id;
        }
      });
    const fiber = hostRunFork(
      Effect.forever(
        Effect.forEach(MOUNTED_AGENT_LAUNCH_TARGETS, read, { concurrency: 'unbounded', discard: true }).pipe(
          Effect.andThen(Effect.sleep('1 second')),
        ),
      ),
    );
    return () => {
      hostRunFork(Fiber.interrupt(fiber));
    };
  }, [hub, registry, remote]);

  const [activeSessionOnly, setActiveSessionOnly] = useState(false);
  const [launchTargetFilter, setLaunchTargetFilter] = useState<RpcWireLaunchTargetFilter>(RPC_WIRE_FILTER_ALL);
  const [sessionFilter, setSessionFilter] = useState(RPC_WIRE_FILTER_ALL);
  const [tagFilter, setTagFilter] = useState(RPC_WIRE_FILTER_ALL);
  const [wireIdFilter, setWireIdFilter] = useState(RPC_WIRE_FILTER_ALL);

  const classification = useMemo(
    () =>
      mergeClassifiedRpcWireLogs(
        wireLogs.map(({ entries, launchTarget }) => classifyRpcWireLog(entries, launchTarget)),
      ),
    [wireLogs],
  );

  const launchTargetForFilters = activeSessionOnly ? RPC_WIRE_FILTER_ALL : launchTargetFilter;
  const sessionOptions = useMemo(
    () => sessionKeysForLaunchTarget(classification.classified, launchTargetForFilters),
    [classification.classified, launchTargetForFilters],
  );
  const effectiveSessionFilter = coerceToAvailable(sessionFilter, sessionOptions);
  const resolvedSessionFilter = resolveSessionFilter(activeSessionOnly, effectiveSessionFilter, activeSessionId);

  const tagOptions = useMemo(
    () =>
      cascadedTags(classification.classified, {
        launchTarget: launchTargetForFilters,
        sessionKey: resolvedSessionFilter,
      }),
    [classification.classified, launchTargetForFilters, resolvedSessionFilter],
  );
  const effectiveTagFilter = coerceToAvailable(tagFilter, tagOptions);

  const idOptions = useMemo(() => {
    if (resolvedSessionFilter === null) {
      return [];
    }
    return cascadedWireIds(classification.classified, {
      launchTarget: launchTargetForFilters,
      sessionKey: resolvedSessionFilter,
      tag: effectiveTagFilter,
    });
  }, [classification.classified, launchTargetForFilters, resolvedSessionFilter, effectiveTagFilter]);

  const effectiveWireIdFilter = coerceToAvailable(wireIdFilter, idOptions);
  const filtered = useMemo(() => {
    if (resolvedSessionFilter === null) {
      return [];
    }
    return filterClassifiedRpcWireEntries(classification.classified, {
      launchTarget: launchTargetForFilters,
      sessionKey: resolvedSessionFilter,
      tag: effectiveTagFilter,
      wireId: effectiveWireIdFilter,
    });
  }, [
    classification.classified,
    effectiveTagFilter,
    effectiveWireIdFilter,
    launchTargetForFilters,
    resolvedSessionFilter,
  ]);

  const entryCount = classification.classified.length;

  if (entryCount === 0) {
    return <p className="text-sm text-muted-foreground">No RPC traffic yet.</p>;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Switch checked={activeSessionOnly} id="rpc-wire-active-session" onCheckedChange={setActiveSessionOnly} />
        <Label className="font-normal" htmlFor="rpc-wire-active-session">
          Active session
        </Label>
        <FilterSelect
          disabled={activeSessionOnly}
          id="rpc-wire-launch-target"
          label="Launch target"
          onChange={value => {
            setLaunchTargetFilter(value as RpcWireLaunchTargetFilter);
          }}
          options={MOUNTED_AGENT_LAUNCH_TARGETS.map(launchTarget => ({
            label: agentLaunchTargetLabel(launchTarget),
            value: launchTarget,
          }))}
          value={launchTargetFilter}
          width="w-36"
        />
        <FilterSelect
          disabled={activeSessionOnly}
          id="rpc-wire-session"
          label="Session"
          onChange={setSessionFilter}
          options={sessionOptions.map(sessionKey => ({ label: sessionKey, value: sessionKey }))}
          value={effectiveSessionFilter}
          width="w-36"
        />
        <FilterSelect
          id="rpc-wire-tag"
          label="Tag"
          onChange={setTagFilter}
          options={tagOptions.map(tag => ({ label: tag, value: tag }))}
          value={effectiveTagFilter}
          width="w-44"
        />
        <FilterSelect
          id="rpc-wire-id"
          label="Id"
          onChange={setWireIdFilter}
          options={idOptions.map(wireId => ({ label: wireId, value: wireId }))}
          value={effectiveWireIdFilter}
          width="w-32"
        />
        <span className="text-xs text-muted-foreground">
          {filtered.length} / {entryCount} shown
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
        {filtered.length === 0 ? (
          <p className="text-sm text-muted-foreground">No RPC traffic match filters.</p>
        ) : (
          filtered.map(({ entry, launchTarget, meta }) => (
            <DiagnosticEntry
              action={
                <Button
                  onClick={() => {
                    hostRunPromise(writeTextToClipboard(rpcWireEntryClipboardText(entry, launchTarget))).catch(
                      onCopyError,
                    );
                  }}
                  size="sm"
                  variant="ghost"
                >
                  copy
                </Button>
              }
              key={entry.id}
              title={
                <>
                  [{agentLaunchTargetLabel(launchTarget)}] {meta.title}
                </>
              }
            >
              <DiagnosticPre>{rpcWireEntryClipboardText(entry, launchTarget)}</DiagnosticPre>
            </DiagnosticEntry>
          ))
        )}
      </div>
    </div>
  );
};

type BuiltInTabProps = {
  readonly canImportFromDev: boolean;
  readonly onCopyError: (error: unknown) => void;
  readonly session?: SessionSnapshot;
};

type BuiltInTab = {
  readonly id: string;
  readonly label: string;
  /** Body handles its own scrolling (the panel body then clips and lays out as a column). */
  readonly ownScroll: boolean;
  readonly padded: boolean;
  readonly render: (props: BuiltInTabProps) => ReactNode;
};

const BUILT_IN_TABS: readonly BuiltInTab[] = [
  {
    id: 'rpc-wire-log',
    label: 'RPC wire',
    ownScroll: true,
    padded: true,
    render: ({ onCopyError }) => <RpcWireLogBody onCopyError={onCopyError} />,
  },
  {
    id: 'provider-state',
    label: 'Provider State',
    ownScroll: false,
    padded: true,
    render: () => <ProviderStateView />,
  },
  {
    id: 'session-state',
    label: 'Session State',
    ownScroll: false,
    padded: true,
    render: ({ session }) => <SessionStateView session={session} />,
  },
  {
    id: 'hub',
    label: 'Hub',
    ownScroll: false,
    padded: true,
    render: ({ canImportFromDev }) => <HubTab canImportFromDev={canImportFromDev} />,
  },
  {
    id: 'atoms',
    label: 'Atoms',
    ownScroll: true,
    padded: true,
    render: ({ onCopyError }) => <AtomsTab nameOf={exportedAtomName} onCopyError={onCopyError} />,
  },
  {
    id: 'fs-mention-listing',
    label: '@ FS listing',
    ownScroll: true,
    padded: false,
    render: () => <FsMentionListingTab />,
  },
  { id: 'composer', label: 'Composer', ownScroll: false, padded: false, render: () => <ComposerTab /> },
  {
    id: 'elicitation-playground',
    label: 'Elicitation Playground',
    ownScroll: false,
    padded: true,
    render: () => <ElicitationPlaygroundTab />,
  },
];

export const DeveloperPanelShell: FC<{
  /** Offers "Import from HOA Dev" in the Hub tab. */
  readonly canImportFromDev?: boolean;
  readonly extraTabs?: readonly DeveloperPanelExtraTab[];
  readonly onClose: () => void;
  readonly onCopyError: (error: unknown) => void;
  readonly session?: SessionSnapshot;
}> = ({ canImportFromDev = false, extraTabs = [], onClose, onCopyError, session }) => {
  const [activeTab, setActiveTab] = useState<DeveloperPanelTab>(BUILT_IN_TABS[0]?.id ?? '');
  const builtIn = BUILT_IN_TABS.find(tab => tab.id === activeTab);
  const containsOwnScroll = builtIn?.ownScroll ?? false;

  return (
    <div className="flex h-full min-h-0 flex-col border-t border-border bg-card">
      <PanelHeader
        closeAriaLabel={CLOSE_DEVELOPER_PANEL_LABEL}
        closeIcon={X}
        onClose={onClose}
        title="Developer panel"
      />
      <Tabs
        className="min-h-0 flex-1 gap-0"
        onValueChange={value => {
          setActiveTab(String(value));
        }}
        value={activeTab}
      >
        <TabsList className="h-auto w-full shrink-0 justify-start overflow-x-auto rounded-none" variant="line">
          {BUILT_IN_TABS.map(tab => (
            <TabsTrigger className="flex-none" key={tab.id} value={tab.id}>
              {tab.label}
            </TabsTrigger>
          ))}
          {extraTabs.map(tab => (
            <TabsTrigger className="flex-none" key={tab.id} value={tab.id}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {[...BUILT_IN_TABS, ...extraTabs].map(tab => (
          <TabsContent
            className={cn(
              'min-h-0',
              tab.id === activeTab && containsOwnScroll ? 'flex flex-col overflow-hidden' : 'overflow-auto',
              'padded' in tab && tab.padded && 'p-4',
            )}
            key={tab.id}
            value={tab.id}
          >
            {tab.id !== activeTab
              ? null
              : 'render' in tab
                ? tab.render({ canImportFromDev, onCopyError, session })
                : tab.content}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
};
