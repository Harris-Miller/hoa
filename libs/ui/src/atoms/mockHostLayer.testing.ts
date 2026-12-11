import type { HostServices } from '@lib/context-services';
import {
  AnalyticsNoopLive,
  AtomicFile,
  BundledResource,
  Clipboard,
  FileDialog,
  Notifier,
  OpenFile,
  OpenUrl,
  OS,
  PathState,
  VscodeExtension,
} from '@lib/context-services';
import { Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { FetchHttpClient } from 'effect/http';
import { layer as posixPathLayer } from 'effect/Path';
import { ChildProcessSpawner } from 'effect/process';

/**
 * The one full mock of every Host services member for libs/ui tests. Override a member by merging a
 * layer after it (`Layer.merge(mockHostLayer, myFsLayer)`; the later layer wins).
 */
export const mockHostLayer: Layer.Layer<HostServices> = Layer.mergeAll(
  AnalyticsNoopLive,
  Layer.succeed(AtomicFile, {
    replaceFileString: () => Effect.void,
  }),
  Layer.succeed(BundledResource, {
    resolve: (resourcePath: string) => Effect.succeed(`/resources/${resourcePath}`),
  }),
  Layer.succeed(Clipboard, {
    readText: () => Effect.succeed(''),
    writeText: () => Effect.void,
  }),
  Layer.succeed(FileDialog, {
    pickFiles: () => Effect.succeed([]),
  }),
  // Never raises anything; window reported focused.
  Layer.succeed(Notifier, {
    isWindowFocused: Effect.succeed(true),
    playSound: Effect.void,
    notify: () => Effect.void,
    supported: 'os',
  }),
  Layer.succeed(OpenUrl, {
    open: () => Effect.void,
  }),
  // Host without editor support: file links render inert.
  Layer.succeed(OpenFile, {
    open: () => Effect.void,
    openImageData: () => Effect.void,
    supported: false,
  }),
  Layer.succeed(OS, {
    arch: () => 'arm64',
    cwd: () => '/home/operator',
    env: () => ({}),
    homedir: () => '/home/operator',
    platform: () => 'linux',
  }),
  // Every path is present (a session's cwd is there to load from); override `stateOf` to test a missing one.
  Layer.succeed(PathState, { stateOf: () => Effect.succeed('present' as const) }),
  // Host without VS Code extension install: the feature is hidden.
  Layer.succeed(VscodeExtension, {
    bundled: Effect.succeed(undefined),
    detect: Effect.succeed({ _tag: 'NotFound' as const }),
    installBundled: Effect.void,
    installedVersion: Effect.succeed(undefined),
    supported: false,
  }),
  // Every path exists (a session's cwd is there to load from); override `exists` to test a missing one.
  layerNoop({ exists: () => Effect.succeed(true) }),
  posixPathLayer,
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(() => Effect.die(new Error('spawner unused'))),
  ),
  FetchHttpClient.layer,
);
