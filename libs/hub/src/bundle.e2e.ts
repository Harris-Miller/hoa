import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The shipped bundles, as a Host runs them: `node hub-launcher.mjs hub.mjs …` against a temp HOA home. Covers what the
 * in-process tests cannot: the launcher's detached spawn, the hub's log file, and the real process exiting once idle.
 * Needs `dist/` (turbo runs `build` before `test`). `it.live`: real processes and timers.
 */
import { assert, describe, it } from '@effect/vitest';
import { Effect, Schedule, Schema } from 'effect';

import { clientsQuery, DEV_DISCOVERY_FILENAME, Discovery, DISCOVERY_FILENAME, HealthPayload } from './protocol.ts';
import { connectTestClient, storeCall } from './testing.ts';

const built = join(import.meta.dirname, '..', 'dist');

/** Exactly the files the desktop app lists as resources (`tauri.conf.json`): a bundle needing any other file fails here. */
const SHIPPED = ['hub-launcher.mjs', 'hub.mjs'];

const dist = mkdtempSync(join(tmpdir(), 'hoa-hub-shipped-'));
for (const file of SHIPPED) {
  copyFileSync(join(built, file), join(dist, file));
}

/**
 * How long a check may take to come true. Generous for a loaded CI runner; a passing check returns as soon as it holds,
 * and a failing one reports its last error rather than a bare timeout.
 */
const POLL_TIMES = 600; // 600 × 50 ms = 30 s

/** Idle grace for hubs a test talks to: long enough that a slow runner cannot lose the hub mid-test. */
const GRACE = ['--idle-grace-ms', '5000'] as const;

const killPublished = (home: string) => {
  for (const filename of [DISCOVERY_FILENAME, DEV_DISCOVERY_FILENAME]) {
    try {
      const discovery = Schema.decodeUnknownSync(Schema.fromJsonString(Discovery))(
        readFileSync(join(home, filename), 'utf8'),
      );
      process.kill(discovery.pid);
    } catch {
      // The hub has already exited or never published its discovery file.
    }
  }
};

/**
 * Run the launcher (it returns once the detached hub is spawned) for a hub on an ephemeral port that exits after going
 * idle (300 ms unless `extraArgs` overrides it). Scoped: whatever hub is still published in `home` when the test ends,
 * including by failure or timeout, is killed so no process outlives its test.
 */
const launch = (home: string, extraArgs: readonly string[] = [], env: Record<string, string> = {}) =>
  Effect.addFinalizer(() =>
    Effect.sync(() => {
      killPublished(home);
    }),
  ).pipe(
    Effect.andThen(
      Effect.sync(() =>
        execFileSync(
          process.execPath,
          [
            join(dist, 'hub-launcher.mjs'),
            join(dist, 'hub.mjs'),
            '--port',
            '0',
            '--idle-grace-ms',
            '300',
            ...extraArgs,
          ],
          { env: { ...process.env, HOA_HOME: home, ...env }, timeout: 30_000 },
        ),
      ),
    ),
  );

/** Retry `check` until it succeeds (up to 30 s). */
const eventually = <A>(check: () => A) =>
  Effect.try(check).pipe(Effect.retry({ schedule: Schedule.spaced('50 millis'), times: POLL_TIMES }));

const readDiscovery = (home: string, filename = DISCOVERY_FILENAME) =>
  eventually(() =>
    Schema.decodeUnknownSync(Schema.fromJsonString(Discovery))(readFileSync(join(home, filename), 'utf8')),
  );

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('hub bundles', () => {
  it.live('the launcher starts a detached hub that logs to the HOA home and exits once idle', () =>
    Effect.gen(function* () {
      const home = mkdtempSync(join(tmpdir(), 'hoa-hub-bundle-'));
      yield* launch(home, GRACE);
      const discovery = yield* readDiscovery(home);
      if (process.platform !== 'win32') {
        assert.strictEqual((statSync(join(home, DISCOVERY_FILENAME)).mode % 0o1000).toString(8), '600');
      }

      const health = yield* Effect.promise(() =>
        fetch(`http://127.0.0.1:${discovery.port}/health`).then(response => response.json()),
      );
      assert.strictEqual(Schema.decodeUnknownSync(HealthPayload)(health).pid, discovery.pid);
      assert.isTrue(existsSync(join(home, 'logs', 'hub.log')));

      // The bundled hub opens its database on `node:sqlite`: ready, with the file published in the HOA home.
      yield* eventually(() => {
        assert.isTrue(existsSync(join(home, 'hoa.sqlite')));
      });
      const ready = yield* Effect.promise(() =>
        fetch(`http://127.0.0.1:${discovery.port}/health`).then(response => response.json()),
      ).pipe(
        Effect.map(Schema.decodeUnknownSync(HealthPayload)),
        Effect.repeat({ schedule: Schedule.spaced('50 millis'), until: payload => payload.ready, times: POLL_TIMES }),
      );
      assert.isTrue(ready.ready);

      // No client ever connects: the hub exits after its grace and takes its discovery file with it.
      yield* eventually(() => {
        assert.isFalse(existsSync(join(home, DISCOVERY_FILENAME)));
      });
      yield* eventually(() => {
        assert.isFalse(isAlive(discovery.pid));
      });
    }).pipe(Effect.scoped),
  );

  it.live('the shipped hub creates an empty database on its first start and serves it through the Hub store', () =>
    Effect.gen(function* () {
      const home = mkdtempSync(join(tmpdir(), 'hoa-hub-first-start-'));
      yield* launch(home, GRACE);
      const discovery = yield* readDiscovery(home);
      yield* Effect.promise(() =>
        fetch(`http://127.0.0.1:${discovery.port}/health`).then(response => response.json()),
      ).pipe(
        Effect.map(Schema.decodeUnknownSync(HealthPayload)),
        Effect.repeat({ schedule: Schedule.spaced('50 millis'), until: payload => payload.ready, times: POLL_TIMES }),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const query = clientsQuery({ appSessionId: 'bundle-test', clientKind: 'test', secret: discovery.secret });
          const client = yield* connectTestClient(discovery.port, query);
          const listed = yield* storeCall(client, 'listProjects', {});
          assert.deepStrictEqual(listed.value, []);
        }),
      );
      yield* eventually(() => {
        assert.isFalse(isAlive(discovery.pid));
      });
    }).pipe(Effect.scoped),
  );

  it.live('runs production and development hubs concurrently with separate discovery records', () =>
    Effect.gen(function* () {
      const home = mkdtempSync(join(tmpdir(), 'hoa-hub-concurrent-'));
      yield* launch(home, [...GRACE, '--build-target', 'prod']);
      yield* launch(home, [...GRACE, '--build-target', 'dev']);
      const prod = yield* readDiscovery(home);
      const dev = yield* readDiscovery(home, DEV_DISCOVERY_FILENAME);
      assert.notStrictEqual(prod.pid, dev.pid);
      assert.notStrictEqual(prod.port, dev.port);
      for (const hub of [prod, dev]) {
        const health = yield* Effect.promise(() =>
          fetch(`http://127.0.0.1:${hub.port}/health`).then(response => response.json()),
        );
        assert.strictEqual(Schema.decodeUnknownSync(HealthPayload)(health).pid, hub.pid);
      }
      yield* eventually(() => {
        assert.isFalse(isAlive(prod.pid));
        assert.isFalse(isAlive(dev.pid));
      });
    }).pipe(Effect.scoped),
  );

  it.live('a hub log over 1 MiB is rotated aside on the next launch', () =>
    Effect.gen(function* () {
      const home = mkdtempSync(join(tmpdir(), 'hoa-hub-bundle-'));
      mkdirSync(join(home, 'logs'));
      const previous = 'x'.repeat(1024 * 1024 + 1);
      writeFileSync(join(home, 'logs', 'hub.log'), previous);
      yield* launch(home, GRACE);
      const discovery = yield* readDiscovery(home);
      assert.strictEqual(readFileSync(join(home, 'logs', 'hub.log.1'), 'utf8'), previous);
      assert.isBelow(statSync(join(home, 'logs', 'hub.log')).size, previous.length);
      yield* eventually(() => {
        assert.isFalse(isAlive(discovery.pid));
      });
    }).pipe(Effect.scoped),
  );

  it.live('a prod-target hub exports nothing, even with an OTLP endpoint in its environment', () =>
    Effect.gen(function* () {
      const requests: string[] = [];
      const collector = yield* Effect.acquireRelease(
        Effect.promise(
          () =>
            new Promise<Server>(done => {
              const server = createServer((request, response) => {
                requests.push(request.url ?? '');
                response.end();
              });
              server.listen(0, '127.0.0.1', () => {
                done(server);
              });
            }),
        ),
        server =>
          Effect.promise(
            () =>
              new Promise<void>(done => {
                server.close(() => {
                  done();
                });
                server.closeAllConnections();
              }),
          ),
      );
      const address = collector.address();
      if (typeof address !== 'object' || address === null) {
        return yield* Effect.die(new Error('fake collector has no port'));
      }
      const home = mkdtempSync(join(tmpdir(), 'hoa-hub-bundle-'));
      yield* launch(home, [...GRACE, '--build-target', 'prod'], {
        OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${address.port}`,
      });
      const discovery = yield* readDiscovery(home);
      yield* Effect.promise(() => fetch(`http://127.0.0.1:${discovery.port}/health`));
      // An exiting hub flushes any pending export, so once it is gone the collector has seen everything it will.
      yield* eventually(() => {
        assert.isFalse(isAlive(discovery.pid));
      });
      assert.deepStrictEqual(requests, []);
    }).pipe(Effect.scoped),
  );
});
