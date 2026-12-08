import { parseArgs } from 'node:util';

/**
 * Hub process entry (bundled as `hub.mjs`): `hub.mjs [--port <n>] [--idle-grace-ms <ms>] [--db <file>] [--build-target dev|prod] [--service-version <v>]`. Normally started detached by
 * `launcher.ts`, never by a client directly.
 */
import { NodeFileSystem, NodePath, NodeRuntime } from '@effect/platform-node';
import { Effect, Layer } from 'effect';

import { PRODUCTION_DATABASE_FILE } from './database/startup.ts';
import { hubHome } from './home.ts';
import { runHubProcess } from './hubProcess.ts';
import { hubServiceVersion, makeHubObservabilityLive } from './observability.ts';
import { DEFAULT_DEV_HUB_PORT, DEFAULT_HUB_PORT } from './protocol.ts';

const { values } = parseArgs({
  options: {
    'build-target': { type: 'string' },
    db: { default: PRODUCTION_DATABASE_FILE, type: 'string' },
    'idle-grace-ms': { default: '30000', type: 'string' },
    port: { type: 'string' },
    'service-version': { type: 'string' },
  },
});

/** Fails closed: anything but an explicit `dev` is prod, so a missing or garbled flag never enables export. */
const buildTarget = values['build-target'] === 'dev' ? 'dev' : 'prod';

/** A bare file name (`hoa.sqlite`, `hoa-<slug>-<hash>.sqlite`) inside the HOA home, never a path. */
const DATABASE_FILE = /^hoa(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?\.sqlite$/u;
if (!DATABASE_FILE.test(values.db)) {
  process.stderr.write('--db must be a database file name such as hoa.sqlite\n');
  process.exit(2);
}

const program = Effect.gen(function* () {
  const hub = yield* runHubProcess({
    databaseFile: values.db,
    home: hubHome(),
    // The legacy JSON import arrives with its own commit; until then a first start begins empty.
    legacyImport: Effect.void,
    buildTarget,
    idleGrace: Number(values['idle-grace-ms']),
    port:
      values.port === undefined
        ? buildTarget === 'dev'
          ? DEFAULT_DEV_HUB_PORT
          : DEFAULT_HUB_PORT
        : Number(values.port),
  });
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
