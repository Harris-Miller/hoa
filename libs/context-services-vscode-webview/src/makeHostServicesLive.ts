import { makeAnalyticsLive } from '@lib/analytics-posthog';
import { buildTarget, WindowId } from '@lib/context-services';
import type { HostServices } from '@lib/context-services';
import { Layer } from 'effect';
import { FetchHttpClient } from 'effect/http';

import { makeAtomicFileLive } from './AtomicFileLive.ts';
import { makeBundledResourceLive } from './BundledResourceLive.ts';
import { makeChildProcessSpawnerLive } from './ChildProcessSpawnerLive.ts';
import { ClipboardLive } from './ClipboardLive.ts';
import { ConfigProviderLive } from './ConfigProviderLive.ts';
import { makeExtensionFetchLive } from './ExtensionFetchLive.ts';
import { makeFileDialogLive } from './FileDialogLive.ts';
import { makeFileSystemLive } from './FileSystemLive.ts';
import { makeNotifierLive } from './NotifierLive.ts';
import { ObservabilityLive } from './ObservabilityLive.ts';
import { makeOpenFileLive } from './OpenFileLive.ts';
import { makeOpenUrlLive } from './OpenUrlLive.ts';
import { makeOsSnapshotLive } from './OsSnapshotLive.ts';
import { PathLive } from './PathLive.ts';
import { makePathStateLive } from './PathStateLive.ts';
import { IpcClient } from './protocol/ipcClient.ts';
import type { IpcPort } from './protocol/port.ts';
import { acquireVsCodeApiPort, vscodeWindowId } from './protocol/vscodeApiPort.ts';
import { VscodeExtensionLive } from './VscodeExtensionLive.ts';

type HostServicesOptions = { readonly client: IpcClient } | { readonly port: IpcPort };

/**
 * Build the Host services Live for the VS Code webview.
 *
 * Provides the portable Host seam, plus ConfigProvider / Observability
 * composition extras (outside the portable Seam); OTLP export is dev-build only, when host `OTEL_*` enables it.
 *
 * Calls {@link acquireVsCodeApi} unless a port or shared client is injected.
 */
/* oxlint-disable typescript/unified-signatures -- AGENTS.md: exclusive port|client via overloads */
export function makeHostServicesLive(): Layer.Layer<HostServices>;
export function makeHostServicesLive(options: { readonly port: IpcPort }): Layer.Layer<HostServices>;
export function makeHostServicesLive(options: { readonly client: IpcClient }): Layer.Layer<HostServices>;
/* oxlint-enable typescript/unified-signatures */
export function makeHostServicesLive(options?: HostServicesOptions): Layer.Layer<HostServices> {
  const client =
    options === undefined
      ? new IpcClient(acquireVsCodeApiPort())
      : 'client' in options
        ? options.client
        : new IpcClient(options.port);

  const osLive = makeOsSnapshotLive(client);

  const fetchLive = makeExtensionFetchLive(client);

  const windowId = vscodeWindowId();

  return Layer.mergeAll(
    windowId === undefined ? Layer.empty : Layer.succeed(WindowId, windowId),
    makeAnalyticsLive(buildTarget, 'vscode').pipe(
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(fetchLive),
      Layer.provide(ConfigProviderLive.pipe(Layer.provide(osLive))),
      Layer.provide(osLive),
    ),
    makeAtomicFileLive(client),
    makeBundledResourceLive(client),
    makeChildProcessSpawnerLive(client),
    ClipboardLive,
    ConfigProviderLive,
    makeFileDialogLive(client),
    makeFileSystemLive(client),
    makeNotifierLive(client),
    makeOpenUrlLive(client),
    makeOpenFileLive(client),
    PathLive,
    makePathStateLive(client),
    VscodeExtensionLive,
    FetchHttpClient.layer.pipe(Layer.provide(fetchLive)),
  ).pipe(
    Layer.provideMerge(osLive),
    Layer.provideMerge(
      ObservabilityLive.pipe(Layer.provide(fetchLive), Layer.provide(ConfigProviderLive.pipe(Layer.provide(osLive)))),
    ),
  );
}
