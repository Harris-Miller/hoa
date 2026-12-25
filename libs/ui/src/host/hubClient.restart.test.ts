import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pid } from 'node:process';

/**
 * The client's startup-restart cycle against a fake hub on a real port: a hub that keeps failing its startup is shut down
 * and started again three times in a row, the blocking screen's Retry runs another cycle, and a hub that reaches ready
 * resets the count. `it.live`: real sockets and timers.
 */
import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { OS } from '@lib/context-services';
import {
  databaseIdentity,
  discoveryFilename,
  HUB_APP_ID,
  PRODUCTION_DATABASE_FILE,
  PROTOCOL_VERSION,
} from '@lib/orchestration/protocol';
import type { StartupCode } from '@lib/orchestration/protocol';
import { Effect, Layer } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import { mockHostLayer } from '../atoms/mockHostLayer.testing.ts';
import { runHubClient } from './hubClient.ts';
import type { RestartCycle } from './hubClient.ts';
import { onHubAvailability, requestHubRetry } from './hubConnection.ts';
import type { HubAvailability } from './hubConnection.ts';
import { startupMessage } from './hubStartupMessage.ts';

const SECRET = 'secret';
const CODE: StartupCode = 'database-damaged';

const freePort = Effect.promise(
  () =>
    new Promise<number>(resolve => {
      const server = createServer();
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        server.close(() => {
          resolve(port);
        });
      });
    }),
);

const homeLayer = (home: string) =>
  Layer.mergeAll(
    mockHostLayer,
    NodeFileSystem.layer,
    NodePath.layer,
    Layer.succeed(OS, {
      arch: () => 'arm64',
      cwd: () => home,
      env: () => ({}),
      homedir: () => home,
      platform: () => platform(),
    }),
  );

/**
 * A hub on `port` that answers `/health` and `/shutdown` only. Each start of it fails its startup until `failures` starts
 * have happened, then it is ready. `started` counts the starts the client asked for.
 */
const fakeHub = (port: number, failures: number) => {
  let server: Server | undefined;
  const state = { started: 0 };
  const listen = () =>
    new Promise<void>(resolve => {
      const next = createServer((request, response) => {
        if (request.url?.startsWith('/shutdown') === true) {
          response.writeHead(200).end();
          const closing = server;
          server = undefined;
          closing?.close();
          closing?.closeAllConnections();
          return;
        }
        const ready = state.started > failures;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            app: HUB_APP_ID,
            ...(ready ? {} : { code: CODE }),
            databaseIdentity: databaseIdentity(PRODUCTION_DATABASE_FILE),
            pid,
            protocolVersion: PROTOCOL_VERSION,
            ready,
          }),
        );
      });
      server = next;
      next.listen(port, '127.0.0.1', () => {
        resolve();
      });
    });
  return {
    /** The launcher: one more start of the hub. */
    start: Effect.promise(async () => {
      state.started += 1;
      await listen();
    }),
    state,
    stop: Effect.sync(() => {
      server?.close();
      server?.closeAllConnections();
    }),
  };
};

const waitFor = (predicate: (availability: HubAvailability) => boolean, seconds = 20) =>
  Effect.callback<HubAvailability>(resume => {
    const unsubscribe = onHubAvailability(next => {
      if (predicate(next)) {
        resume(Effect.succeed(next));
      }
    });
    return Effect.sync(unsubscribe);
  }).pipe(Effect.timeout(`${seconds} seconds`));

const isMessage = (code: StartupCode) => (availability: HubAvailability) =>
  availability._tag === 'unavailable' && availability.reason === startupMessage(code);

/** A HOA home with the discovery file of the hub the fake stands in for. */
const makeHome = (port: number) => {
  const home = mkdtempSync(join(tmpdir(), 'hoa-restart-'));
  mkdirSync(join(home, '.hoa'));
  writeFileSync(
    join(home, '.hoa', discoveryFilename('prod')),
    JSON.stringify({
      databaseIdentity: databaseIdentity(PRODUCTION_DATABASE_FILE),
      pid,
      port,
      protocolVersion: PROTOCOL_VERSION,
      secret: SECRET,
    }),
  );
  return home;
};

/** Runs `body` with a fake hub that is ready from its `readyAtStart`th start (never, when infinite), and a client on it. */
const withClient = (
  readyAtStart: number,
  body: (hub: ReturnType<typeof fakeHub>, cycle: RestartCycle) => Effect.Effect<void, unknown>,
) =>
  Effect.gen(function* () {
    const port = yield* freePort;
    const home = makeHome(port);
    yield* Effect.gen(function* () {
      const hub = fakeHub(port, readyAtStart - 1);
      yield* Effect.addFinalizer(() => hub.stop);
      const cycle: RestartCycle = { attempts: 0 };
      // The hub that is already running; only the starts the client asks for are counted.
      yield* hub.start;
      hub.state.started = 0;
      yield* Effect.forkScoped(
        runHubClient({ clientKind: 'test', port, registry: AtomRegistry.make(), startHub: hub.start }, cycle),
      );
      yield* body(hub, cycle);
    }).pipe(Effect.scoped, Effect.provide(homeLayer(home)));
  });

describe('hub client startup restarts', () => {
  it.live(
    'restarts a hub that fails its startup three times, shows the reason, and Retry runs another cycle',
    () =>
      withClient(Number.POSITIVE_INFINITY, (hub, cycle) =>
        Effect.gen(function* () {
          yield* waitFor(isMessage(CODE));
          assert.strictEqual(hub.state.started, 3);
          assert.strictEqual(cycle.attempts, 3);

          // The automatic cycle is spent: the screen stays up until the user presses Retry, which starts another one.
          requestHubRetry();
          // Not the same availability event that was just delivered.
          yield* Effect.sleep('100 millis');
          yield* waitFor(isMessage(CODE));
          assert.strictEqual(hub.state.started, 6);
        }),
      ),
    60_000,
  );

  it.live(
    'resets the restart count once a hub reaches ready',
    () =>
      withClient(3, (hub, cycle) =>
        Effect.gen(function* () {
          // Ready on its third start; the fake serves no WebSocket, so the client then reports it cannot connect.
          yield* waitFor(
            availability => availability._tag === 'unavailable' && availability.reason.includes('Could not connect'),
          );
          assert.strictEqual(hub.state.started, 3);
          assert.strictEqual(cycle.attempts, 0);
        }),
      ),
    60_000,
  );
});
