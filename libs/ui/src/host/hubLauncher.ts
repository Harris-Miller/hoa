import { appVersion, buildTarget, BundledResource, devBranch, OS } from '@lib/context-services';
import { defaultSettings, readUserSettings } from '@lib/hoa-home';
import { branchDatabase, DEFAULT_DEV_HUB_PORT, DEFAULT_HUB_PORT, PRODUCTION_DATABASE_FILE } from '@lib/hub/protocol';
import type { ClientKind } from '@lib/hub/protocol';
/**
 * Starting the hub from a Harness. The client spawns the bundled launcher through the normal `ChildProcessSpawner`;
 * the launcher starts the hub detached and exits at once, so the hub is no Host's tracked child and outlives whichever
 * window started it (root ADR 0003: the exception to VS Code ADR 0003, "webview lifetime equals process lifetime").
 */
import { PROCESS_EXIT_CODE, PROCESS_STDERR } from '@lib/hub/telemetryKeys';
import { Effect, Option, Redacted, Schema } from 'effect';

import { requireExecutableOnPath } from './findExecutableOnPath.ts';
import { HubUnavailable } from './hubClient.ts';
import type { HubClientOptions } from './hubClient.ts';
import type { HubToolContext } from './hubToolHandler.ts';
import { runCapturedProcess } from './runCapturedProcess.ts';

/** Same relative path in both Hosts: Tauri resources (`tauri.conf.json`) and the extension root (VS Code build). */
export const HUB_RESOURCE = 'hub/hub.mjs';
export const HUB_LAUNCHER_RESOURCE = 'hub/hub-launcher.mjs';

/** `OS.env` markers the VS Code extension host adds; the desktop Host sets neither. */
const VSCODE_HOST_ENV = 'HOA_HOST';
const VSCODE_REMOTE_ENV = 'HOA_VSCODE_REMOTE_NAME';

/**
 * The `hubPort` User setting. Read leniently from `settings.json`'s open record rather than declared in the strict
 * schema: a bad value there would make every other setting fall back to its default.
 */
const decodeHubPort = Schema.decodeUnknownOption(Schema.Int.check(Schema.isBetween({ maximum: 65_535, minimum: 1 })));

const cannotStart = () =>
  new HubUnavailable({ reason: 'Could not start the HOA hub. Its log is at ~/.hoa/logs/hub.log.' });

export const launchHub = Effect.fnUntraced(function* (
  port: number,
  databaseFile = PRODUCTION_DATABASE_FILE,
  target = buildTarget,
) {
  yield* requireExecutableOnPath('node').pipe(
    Effect.mapError(
      () =>
        new HubUnavailable({ reason: 'Node.js was not found on PATH. Install Node.js 22.16 or later, then restart.' }),
    ),
  );
  const resources = yield* BundledResource;
  const missing = () =>
    new HubUnavailable({ reason: 'This build does not include the HOA hub. Reinstall or rebuild the app.' });
  const launcher = yield* resources.resolve(HUB_LAUNCHER_RESOURCE).pipe(Effect.mapError(missing));
  const hub = yield* resources.resolve(HUB_RESOURCE).pipe(Effect.mapError(missing));
  const result = yield* runCapturedProcess('node', [
    launcher,
    hub,
    '--port',
    String(port),
    '--build-target',
    target,
    '--db',
    databaseFile,
    '--service-version',
    appVersion,
  ]).pipe(Effect.mapError(cannotStart));
  if (result.exitCode !== 0) {
    yield* Effect.logWarning('Hub launcher failed').pipe(
      Effect.annotateLogs({ [PROCESS_EXIT_CODE]: result.exitCode, [PROCESS_STDERR]: Redacted.make(result.stderr) }),
    );
    return yield* cannotStart();
  }
});

/**
 * This Host's hub client options, or the reason it must run degraded. A remote VS Code window (SSH, WSL, containers,
 * Codespaces) runs its agents on the remote machine, which cannot reach a hub on this one.
 */
export const hostHubClientOptions = Effect.fnUntraced(function* (
  registry: HubToolContext['registry'],
  target: 'dev' | 'prod' = buildTarget,
  branch: string | undefined = target === 'dev' ? devBranch : undefined,
) {
  const env = (yield* OS).env();
  const remote = env[VSCODE_REMOTE_ENV];
  if (remote !== undefined && remote !== '') {
    return yield* new HubUnavailable({
      reason: `This is a remote window (${remote}); HOA hub features only work in local windows. Open the folder in a local window to use them.`,
    });
  }
  const clientKind: ClientKind = env[VSCODE_HOST_ENV] === 'vscode' ? 'vscode' : 'desktop';
  const settings = yield* readUserSettings().pipe(Effect.orElseSucceed(() => defaultSettings));
  const prodPort = Option.getOrElse(decodeHubPort(settings.hubPort), () => DEFAULT_HUB_PORT);
  const devPort = Option.getOrElse(decodeHubPort(settings.devHubPort), () => DEFAULT_DEV_HUB_PORT);
  const branchInfo = branch === undefined ? undefined : branchDatabase(branch);
  const branchPorts = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown))(
    settings.devBranchHubPorts,
  );
  const override =
    branchPorts._tag === 'Some' && branch !== undefined
      ? decodeHubPort(branchPorts.value[branch])
      : Option.none<number>();
  const branchPort = branchInfo === undefined ? undefined : Option.getOrElse(override, () => branchInfo.port);
  if (branchPort !== undefined && (branchPort === prodPort || branchPort === devPort)) {
    return yield* new HubUnavailable({
      reason:
        'The branch hub port conflicts with the production or packaged development hub port. Set a different port in "devBranchHubPorts" in ~/.hoa/settings.json.',
    });
  }
  if (target === 'dev' && devPort === prodPort) {
    return yield* new HubUnavailable({
      reason:
        'The development hub port conflicts with the production hub port. Set "devHubPort" in ~/.hoa/settings.json to a different port.',
    });
  }
  const port = branchPort ?? (target === 'dev' ? devPort : prodPort);
  const databaseFile = branchInfo?.file ?? PRODUCTION_DATABASE_FILE;
  return {
    clientKind,
    buildTarget: target,
    port,
    databaseFile,
    ...(branchInfo === undefined
      ? {}
      : {
          production: {
            port: prodPort,
            packagedDevPort: devPort,
            startHub: launchHub(prodPort, PRODUCTION_DATABASE_FILE, 'prod'),
          },
        }),
    registry,
    startHub: launchHub(port, databaseFile, target),
  } satisfies HubClientOptions<unknown>;
});
