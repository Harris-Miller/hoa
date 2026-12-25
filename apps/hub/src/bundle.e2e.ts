import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The shipped bundles, as a Host runs them: `node hub-launcher.mjs hub.mjs …` against a temp HOA home. Covers what the
 * in-process tests cannot: the launcher's detached spawn, the hub's log file, and the real process exiting once idle.
 * Needs `dist/` (turbo runs `build` before `test`). `it.live`: real processes and timers.
 */
import { assert, describe, it } from '@effect/vitest';
import {
  clientsQuery,
  DEV_DISCOVERY_FILENAME,
  Discovery,
  DISCOVERY_FILENAME,
  HealthPayload,
} from '@lib/orchestration/protocol';
import { Effect, Schedule, Schema, Scope } from 'effect';
import { TestClock } from 'effect/testing';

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

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * Every hub this launch started, found without the discovery file (a detached child may exist before it publishes one,
 * or after it removed it): its command line carries a unique `--service-version` marker. Only marker-matching
 * processes are ever signalled, never a pid read from a file, so a recycled pid cannot be hit. A failing lookup throws:
 * an unknown process table must not pass for "no hubs".
 */
const markedPids = (marker: string): number[] => {
  const result =
    process.platform === 'win32'
      ? spawnSync(
          'powershell',
          [
            '-NoProfile',
            '-Command',
            `Get-CimInstance Win32_Process -Filter "Name='node.exe' AND CommandLine LIKE '%${marker}%'" | ForEach-Object { $_.ProcessId }`,
          ],
          { encoding: 'utf8' },
        )
      : spawnSync('pgrep', ['-f', marker], { encoding: 'utf8' });
  // pgrep exits 1 for "no match"; PowerShell prints nothing and exits 0.
  if (result.error !== undefined || (result.status !== 0 && !(result.status === 1 && process.platform !== 'win32'))) {
    throw new Error(`could not list hub processes: ${String(result.error ?? result.stderr)}`);
  }
  return result.stdout
    .split('\n')
    .map(Number)
    .filter(pid => pid > 0 && pid !== process.pid);
};

const sleep = (ms: number) =>
  new Promise<void>(done => {
    setTimeout(done, ms);
  });

const signal = (pid: number, name: NodeJS.Signals) => {
  try {
    process.kill(pid, name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
      throw error;
    }
  }
};

const waitDead = async (pids: readonly number[], ms: number): Promise<number[]> => {
  const alive = pids.filter(isAlive);
  if (alive.length === 0 || ms <= 0) {
    return alive;
  }
  await sleep(50);
  return await waitDead(alive, ms - 50);
};

const logTail = (home: string): string => {
  try {
    return readFileSync(join(home, 'logs', 'hub.log'), 'utf8').slice(-4000);
  } catch {
    return '(no hub.log)';
  }
};

/**
 * Stop every hub carrying one of `markers` and wait until each is gone. The process table is re-read after each pass
 * until a pass finds nothing, so a hub spawned late (a launcher killed mid-spawn) is caught too; a hub that survives
 * even SIGKILL fails the test.
 */
const reap = async (markers: readonly string[], pass = 0): Promise<void> => {
  const pids = [...new Set(markers.flatMap(markedPids))];
  if (pids.length === 0) {
    return;
  }
  if (pass >= 5) {
    throw new Error(`hub process(es) ${pids.join(', ')} outlived their test`);
  }
  for (const pid of pids) {
    signal(pid, 'SIGTERM');
  }
  for (const pid of await waitDead(pids, 10_000)) {
    signal(pid, 'SIGKILL');
  }
  await waitDead(pids, 5000);
  await reap(markers, pass + 1);
};

/**
 * Run the launcher (it returns once the detached hub is spawned) for a hub on an ephemeral port that exits after going
 * idle (8 s after its last client leaves, unless `extraArgs` overrides it). Scoped: when the test ends, by pass, failure or timeout, every hub it
 * launched is found by its marker, stopped and awaited, and the hub log is printed if the test failed.
 */
const launch = (home: string, extraArgs: readonly string[] = [], env: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const marker = `bundle-e2e-${crypto.randomUUID()}`;
    // Ownership: `execFileSync` returns (or, on timeout, kills the launcher and returns) only once the launcher process
    // is gone, and the launcher spawns the hub before it exits. So by the time this finalizer runs, any hub it will ever
    // start already exists with the marker on its command line, and the lookup in `reap` cannot miss a late one.
    // The finalizer is registered before the spawn so a failed launch is cleaned up too.
    yield* Effect.addFinalizer(exit =>
      Effect.promise(async () => {
        if (exit._tag === 'Failure') {
          console.error(`--- hub.log for ${home} ---\n${logTail(home)}`);
        }
        await reap([marker]);
      }),
    );
    yield* Effect.try({
      try: () =>
        execFileSync(
          process.execPath,
          [
            join(dist, 'hub-launcher.mjs'),
            join(dist, 'hub.mjs'),
            '--port',
            '0',
            '--idle-grace-ms',
            '8000',
            '--service-version',
            marker,
            ...extraArgs,
          ],
          { env: { ...process.env, HOA_HOME: home, ...env }, timeout: 30_000, encoding: 'utf8', stdio: 'pipe' },
        ),
      catch: error => {
        const { stderr, stdout } = error as { stderr?: string; stdout?: string };
        return new Error(
          `launcher failed: ${String(error)}\nstdout: ${stdout ?? ''}\nstderr: ${stderr ?? ''}\n${logTail(home)}`,
        );
      },
    });
    return marker;
  });

/** Retry `check` until it succeeds (up to 30 s). */
const eventually = <A>(check: () => A) =>
  Effect.try(check).pipe(Effect.retry({ schedule: Schedule.spaced('50 millis'), times: POLL_TIMES }));

const readDiscovery = (home: string, filename = DISCOVERY_FILENAME) =>
  eventually(() =>
    Schema.decodeUnknownSync(Schema.fromJsonString(Discovery))(readFileSync(join(home, filename), 'utf8')),
  );

/** Poll `/health` until the hub reports ready (database open); fails with the last payload if it never does. */
const awaitReady = (port: number) =>
  Effect.promise(() => fetch(`http://127.0.0.1:${port}/health`).then(response => response.json())).pipe(
    Effect.map(Schema.decodeUnknownSync(HealthPayload)),
    Effect.repeat({ schedule: Schedule.spaced('50 millis'), until: payload => payload.ready, times: POLL_TIMES }),
    Effect.tap(payload =>
      payload.ready ? Effect.void : Effect.die(new Error(`hub never became ready: ${JSON.stringify(payload)}`)),
    ),
  );

/** Connect a client once the hub is ready (`/clients` answers 503 until its database is open). */
const connectClient = (hub: Discovery) =>
  awaitReady(hub.port).pipe(
    Effect.andThen(
      connectTestClient(
        hub.port,
        clientsQuery({ appSessionId: 'bundle-test', clientKind: 'test', secret: hub.secret, windowId: 'bundle-test' }),
      ),
    ),
  );

/**
 * Hold a client on `hub` while `body` runs, so the hub cannot idle out mid-verification however slow the runner, then
 * release it and wait for the hub to exit once its grace passes (a ready hub refuses `POST /shutdown`).
 */
const whileConnected = <A, E, R>(hubs: readonly Discovery[], body: Effect.Effect<A, E, R>) =>
  Effect.scoped(Effect.forEach(hubs, connectClient, { concurrency: 'unbounded' }).pipe(Effect.andThen(body))).pipe(
    Effect.tap(() =>
      eventually(() => {
        for (const hub of hubs) {
          assert.isFalse(isAlive(hub.pid));
        }
      }),
    ),
  );

/** A port nothing listens on right now. */
const freePort = Effect.promise(
  () =>
    new Promise<number>(done => {
      const server = createServer().listen(0, '127.0.0.1', () => {
        const address = server.address();
        server.close(() => {
          done(typeof address === 'object' && address !== null ? address.port : 0);
        });
      });
    }),
);

/** Every file under `root` with its content and modification time: equal before and after means untouched. */
const treeOf = (root: string): readonly (readonly [string, string, number])[] =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(name => statSync(join(root, name)).isFile())
    .sort()
    .map(name => [name, readFileSync(join(root, name), 'utf8'), statSync(join(root, name)).mtimeMs] as const);

/** A managed Claude runtime under `home` whose adapter entry runs `body`. */
const writeRuntime = (home: string, version: string, body: string) => {
  const provider = join(home, 'providers', 'claude-agent-acp');
  const adapter = join(
    provider,
    'runtime',
    version,
    'node_modules',
    '@agentclientprotocol',
    'claude-agent-acp',
    'dist',
  );
  mkdirSync(adapter, { recursive: true });
  writeFileSync(join(adapter, 'index.js'), body);
  writeFileSync(join(provider, 'runtime', version, 'package.json'), '{"type":"module"}');
  const entry = {
    dir: `runtime/${version}`,
    distribution: { _tag: 'npm', package: '@agentclientprotocol/claude-agent-acp', version },
    state: { _tag: 'completed' },
    version,
  };
  writeFileSync(
    join(provider, 'current.json'),
    JSON.stringify({ active: { dir: entry.dir, version }, catalog: [entry], schemaVersion: 1 }),
  );
};

describe('hub bundles', () => {
  it.effect.skipIf(process.platform === 'win32')(
    'a Dev Hub reads settings and Provider runtimes from the Dev home, caches there, and leaves production alone',
    () =>
      Effect.gen(function* () {
        const userHome = mkdtempSync(join(tmpdir(), 'hoa-hub-profiles-'));
        const devHome = join(userHome, '.hoa-dev');
        const prodHome = join(userHome, '.hoa');
        const port = yield* freePort;
        mkdirSync(devHome);
        mkdirSync(prodHome);
        writeFileSync(
          join(devHome, 'settings.json'),
          JSON.stringify({
            devHubPort: port,
            providerEnabled: {
              'claude-agent-acp': true,
              'codex-acp': false,
              'antigravity-acp': false,
            },
          }),
        );
        // Production disables the Provider and holds a runtime that fails: reading either would leave no Dev cache.
        writeFileSync(join(prodHome, 'settings.json'), '{"providerEnabled":{"claude-agent-acp":false}}');
        writeRuntime(prodHome, '9.9.9', 'process.exit(1);');
        const mock = join(import.meta.dirname, '../../../libs/mock-acp-agent/src/main.ts');
        writeRuntime(devHome, '1.0.0', `await import(${JSON.stringify(pathToFileURL(mock).href)});`);
        const bin = join(userHome, 'bin');
        mkdirSync(bin);
        writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho \'{"loggedIn":true}\'\n', { mode: 0o755 });
        const production = treeOf(prodHome);

        yield* launch(devHome, ['--build-target', 'dev', '--port', String(port)], {
          HOA_HOME: '',
          HOA_MOCK_ACP_SCENARIO: 'basic-stream',
          HOA_MOCK_ACP_SESSION_COUNT: '4',
          HOME: userHome,
          PATH: `${bin}:${process.env.PATH ?? ''}`,
        });
        const discovery = yield* readDiscovery(devHome, DEV_DISCOVERY_FILENAME);
        yield* whileConnected(
          [discovery],
          eventually(() =>
            readFileSync(join(devHome, 'providers', 'claude-agent-acp', 'config-option-index.json'), 'utf8'),
          ).pipe(
            Effect.andThen(
              Effect.gen(function* () {
                const client = yield* connectTestClient(
                  port,
                  clientsQuery({
                    appSessionId: 'bundle-settings',
                    clientKind: 'test',
                    secret: discovery.secret,
                    settings: true,
                    windowId: 'bundle-settings',
                  }),
                );
                client.send({ patch: { chatWidth: 'wide' }, requestId: 'dev-write', type: 'patchSettings' });
                const result = yield* Effect.promise(() => client.waitFor(frame => frame.requestId === 'dev-write'));
                assert.strictEqual(result.status, 'ok');
                assert.deepStrictEqual(JSON.parse(readFileSync(join(devHome, 'settings.json'), 'utf8')), {
                  chatWidth: 'wide',
                  devHubPort: port,
                  providerEnabled: { 'claude-agent-acp': true, 'codex-acp': false, 'antigravity-acp': false },
                });
                client.close();
              }),
            ),
          ),
        );
        assert.deepStrictEqual(treeOf(prodHome), production);
      }).pipe(Effect.scoped, TestClock.withLive),
  );

  it.live('the launcher starts a detached hub that logs to the HOA home and exits once its last client leaves', () =>
    Effect.gen(function* () {
      const home = mkdtempSync(join(tmpdir(), 'hoa-hub-bundle-'));
      yield* launch(home);
      const discovery = yield* readDiscovery(home);
      yield* whileConnected(
        [discovery],
        Effect.gen(function* () {
          if (process.platform !== 'win32') {
            assert.strictEqual((statSync(join(home, DISCOVERY_FILENAME)).mode % 0o1000).toString(8), '600');
          }
          assert.isTrue(existsSync(join(home, 'logs', 'hub.log')));
          assert.strictEqual((yield* awaitReady(discovery.port)).pid, discovery.pid);
          // The bundled hub opens its database on `node:sqlite`: ready, with the file published in the HOA home.
          assert.isTrue(existsSync(join(home, 'hoa.sqlite')));
        }),
      );
      // The hub exits after its grace and takes its discovery file with it.
      yield* eventually(() => {
        assert.isFalse(existsSync(join(home, DISCOVERY_FILENAME)));
      });
    }).pipe(Effect.scoped),
  );

  it.live('refuses malformed User settings before opening the database or seeding Providers', () =>
    Effect.gen(function* () {
      const home = mkdtempSync(join(tmpdir(), 'hoa-hub-settings-'));
      const file = join(home, 'settings.json');
      const malformed = '{"providerEnabled":true}';
      writeFileSync(file, malformed);

      yield* launch(home);
      const discovery = yield* readDiscovery(home);
      const health = yield* Effect.promise(() =>
        fetch(`http://127.0.0.1:${discovery.port}/health`).then(response => response.json()),
      ).pipe(
        Effect.map(Schema.decodeUnknownSync(HealthPayload)),
        Effect.repeat({
          schedule: Schedule.spaced('50 millis'),
          until: payload => payload.code !== undefined,
          times: 60,
        }),
      );
      assert.strictEqual(health.code, 'settings-unavailable');
      assert.isFalse(health.ready);
      assert.strictEqual(readFileSync(file, 'utf8'), malformed);
      assert.isFalse(existsSync(join(home, 'hoa.sqlite')));
    }).pipe(Effect.scoped),
  );

  it.live('a hub nobody ever connects to exits after its grace and removes its discovery file', () =>
    Effect.gen(function* () {
      const home = mkdtempSync(join(tmpdir(), 'hoa-hub-never-'));
      const marker = yield* launch(home, ['--idle-grace-ms', '1000']);
      // The hub's own log is the evidence that it ran and idled out, so a slow runner cannot miss a live window.
      yield* eventually(() => {
        assert.include(readFileSync(join(home, 'logs', 'hub.log'), 'utf8'), 'Hub idle; exiting');
      });
      yield* eventually(() => {
        assert.isFalse(existsSync(join(home, DISCOVERY_FILENAME)));
        assert.deepStrictEqual(markedPids(marker), []);
      });
    }).pipe(Effect.scoped),
  );

  it.live('the shipped hub creates an empty database on its first start and serves it through the Hub store', () =>
    Effect.gen(function* () {
      const home = mkdtempSync(join(tmpdir(), 'hoa-hub-first-start-'));
      yield* launch(home);
      const discovery = yield* readDiscovery(home);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const client = yield* connectClient(discovery);
          assert.deepStrictEqual((yield* storeCall(client, 'listProjects', {})).value, []);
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
      const devHome = mkdtempSync(join(tmpdir(), 'hoa-hub-concurrent-dev-'));
      const hubScope = yield* Effect.scope;
      const [prod, dev] = yield* Effect.scoped(
        Effect.gen(function* () {
          // Each hub gets its client before the next one is launched, so a slow launch cannot idle out the first.
          yield* launch(home, ['--build-target', 'prod']).pipe(Scope.provide(hubScope));
          const prodHub = yield* readDiscovery(home);
          yield* connectClient(prodHub);
          // Each profile has its own home, so the two `hoa.sqlite` files never contend.
          yield* launch(devHome, ['--build-target', 'dev']).pipe(Scope.provide(hubScope));
          const devHub = yield* readDiscovery(devHome, DEV_DISCOVERY_FILENAME);
          yield* connectClient(devHub);
          assert.notStrictEqual(prodHub.pid, devHub.pid);
          assert.notStrictEqual(prodHub.port, devHub.port);
          for (const hub of [prodHub, devHub]) {
            assert.strictEqual((yield* awaitReady(hub.port)).pid, hub.pid);
          }
          return [prodHub, devHub] as const;
        }),
      );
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
      yield* launch(home);
      const discovery = yield* readDiscovery(home);
      assert.strictEqual(readFileSync(join(home, 'logs', 'hub.log.1'), 'utf8'), previous);
      assert.isBelow(statSync(join(home, 'logs', 'hub.log')).size, previous.length);
      yield* whileConnected([discovery], Effect.void);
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
      yield* launch(home, ['--build-target', 'prod'], {
        OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${address.port}`,
      });
      const discovery = yield* readDiscovery(home);
      // An exiting hub flushes any pending export, so once it is gone the collector has seen everything it will.
      yield* whileConnected([discovery], awaitReady(discovery.port));
      assert.deepStrictEqual(requests, []);
    }).pipe(Effect.scoped),
  );
});
