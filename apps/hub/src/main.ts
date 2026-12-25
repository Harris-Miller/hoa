import { parseArgs } from 'node:util';

/**
 * Hub process entry (bundled as `hub.mjs`): `hub.mjs [--port <n>] [--idle-grace-ms <ms>] [--build-target dev|prod] [--service-version <v>] [--start-providers <launch targets>]`. Normally started detached by
 * `launcher.ts`, never by a client directly.
 */
import { NodeFileSystem, NodePath, NodeRuntime } from '@effect/platform-node';
import { ALL_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import { DEFAULT_DEV_HUB_PORT, DEFAULT_HUB_PORT } from '@lib/orchestration/protocol';
import { Effect, Layer, Redacted } from 'effect';

import { PRODUCTION_DATABASE_FILE } from './database/startup.ts';
import { hubHome, peerHubHome } from './home.ts';
import { runHubProcess } from './hubProcess.ts';
import { hubServiceVersion, makeHubObservabilityLive } from './observability.ts';

const { values } = parseArgs({
  options: {
    'build-target': { type: 'string' },
    'idle-grace-ms': { default: '30000', type: 'string' },
    port: { type: 'string' },
    'service-version': { type: 'string' },
    /** Dev builds only, for verifying the Hub's Harness before any app uses it: no client passes it. */
    'start-providers': { type: 'string' },
  },
});

/** Fails closed: anything but an explicit `dev` is prod, so a missing or garbled flag never enables export. */
const buildTarget = values['build-target'] === 'dev' ? 'dev' : 'prod';

const program = Effect.gen(function* () {
  const hub = yield* runHubProcess({
    databaseFile: PRODUCTION_DATABASE_FILE,
    home: hubHome(buildTarget),
    peerHome: peerHubHome(buildTarget),
    buildTarget,
    idleGrace: Number(values['idle-grace-ms']),
    port:
      values.port === undefined
        ? buildTarget === 'dev'
          ? DEFAULT_DEV_HUB_PORT
          : DEFAULT_HUB_PORT
        : Number(values.port),
  });
  const starting = values['start-providers'];
  if (buildTarget === 'dev' && starting !== undefined) {
    yield* hub.awaitStartup.pipe(
      Effect.andThen(
        Effect.forEach(
          ALL_AGENT_LAUNCH_TARGETS.filter(target => starting.split(',').includes(target)),
          target => hub.harness?.startProvider(target) ?? Effect.void,
          { discard: true },
        ),
      ),
      Effect.catchCause(cause => Effect.logError('Provider start failed', Redacted.make(cause))),
      Effect.forkScoped,
    );
  }
  yield* hub.awaitIdle;
  yield* Effect.logInfo('Hub idle; exiting');
}).pipe(
  Effect.scoped,
  Effect.provide(
    Layer.mergeAll(
      NodeFileSystem.layer,
      NodePath.layer,
      makeHubObservabilityLive(buildTarget, hubServiceVersion(values['service-version'])),
    ),
  ),
);

NodeRuntime.runMain(program);
