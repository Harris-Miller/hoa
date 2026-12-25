import { join } from 'node:path';
import { inspect } from 'node:util';

import { assert, describe, it } from '@effect/vitest';
import { OS } from '@lib/context-services';
import {
  beginRuntimeAttempt,
  LaunchTargetSchema,
  markRuntimePendingDelete,
  readProviderRuntimeState,
  writeProviderRuntimeDocument,
} from '@lib/hoa-home';
import type { ProviderDistribution } from '@lib/hoa-home';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { Effect, Layer, Redacted, Sink, Stream } from 'effect';
import * as PlatformError from 'effect/PlatformError';
import { ChildProcessSpawner } from 'effect/process';
import { expectTypeOf } from 'vitest';

import { makeAcpLaunchCommand } from './acpLaunchCommand.ts';
import {
  activateDownloadedRuntime,
  cleanupProviderRuntimes,
  deactivateRuntime,
  downloadProviderRuntime,
  isManagedProvider,
  purgeAllRuntimes,
  purgeSupersededRuntimes,
  readRuntimeSnapshot,
  resolveActiveRuntime,
  resolveLatestRuntime,
} from './providerRuntime.ts';
import type { ManagedProviderLaunchTarget } from './providerRuntime.ts';

const ROOT = '/home/operator/.hoa/providers';
const CLAUDE = `${ROOT}/claude-agent-acp`;
const ENTRY = (version: string) =>
  `${CLAUDE}/runtime/${version}/node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js`;
const npm = (version: string): ProviderDistribution => ({
  _tag: 'npm',
  package: '@agentclientprotocol/claude-agent-acp',
  version,
});

type SpawnResult = { readonly exitCode: number; readonly stderr?: string; readonly stdout?: string };
type Spawned = { readonly args: readonly string[]; readonly command: string };

const spawnerLayer = (
  respond: (call: Spawned) => Effect.Effect<SpawnResult, PlatformError.PlatformError>,
  calls: Spawned[],
) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(command => {
      if (command._tag !== 'StandardCommand') return Effect.die('Expected structured argv');
      const call = {
        args: command.args.map(arg => (Redacted.isRedacted(arg) ? Redacted.value(arg) : arg)),
        command: command.command,
      };
      calls.push(call);
      return respond(call).pipe(
        Effect.map(result =>
          ChildProcessSpawner.makeHandle({
            all: Stream.empty,
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(result.exitCode)),
            exitStatus: Effect.succeed(ChildProcessSpawner.ExitCode(result.exitCode)).pipe(
              Effect.map(code => ({ _tag: 'Exited' as const, code })),
            ),
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            pid: ChildProcessSpawner.ProcessId(1),
            stderr: Stream.make(new TextEncoder().encode(result.stderr ?? '')),
            stdin: Sink.drain,
            stdout: Stream.make(new TextEncoder().encode(result.stdout ?? '')),
            unref: Effect.succeed(Effect.void),
          }),
        ),
      );
    }),
  );

const npmInstalls =
  (store: Map<string, MapFsEntry>, options: { readonly exitCode?: number; readonly writeEntry?: boolean } = {}) =>
  (call: Spawned): Effect.Effect<SpawnResult, PlatformError.PlatformError> =>
    Effect.sync(() => {
      if (call.command === 'npm' && call.args[0] === '--version') {
        return { exitCode: 0, stdout: '10.8.1\n' };
      }
      if (call.command === 'npm' && call.args[0] === 'view') {
        return { exitCode: 0, stdout: '2.0.0\n' };
      }
      if (call.command === 'npm' && call.args[0] === 'install') {
        const prefix = call.args[2] ?? '';
        if (options.writeEntry !== false) {
          store.set(`${prefix}/node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js`, {
            content: '//',
            kind: 'file',
          });
        }
        return { exitCode: options.exitCode ?? 0, stderr: (options.exitCode ?? 0) === 0 ? '' : 'npm ERR! boom' };
      }
      return { exitCode: 0 };
    });

const target = LaunchTargetSchema.make('claude-agent-acp');

const run = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  store: Map<string, MapFsEntry>,
  respond: ReturnType<typeof npmInstalls>,
  calls: Spawned[] = [],
) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(mapFsTestServices(store), spawnerLayer(respond, calls)).pipe(Layer.provideMerge(Layer.empty)),
    ),
  );

describe('provider runtime download (npm)', () => {
  it.effect('launches the active ACP adapter with its private entry path redacted in argv', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>([
        ['/tools/node', { content: '', kind: 'file' }],
        ['/tools/claude', { content: '', kind: 'file' }],
      ]);
      const install = npmInstalls(store);
      const command = yield* run(
        Effect.gen(function* () {
          yield* downloadProviderRuntime('claude-agent-acp', npm('1.0.0'));
          const os = yield* OS;
          return yield* makeAcpLaunchCommand('claude-agent-acp').pipe(
            Effect.provideService(OS, { ...os, env: () => ({ PATH: '/tools' }) }),
          );
        }),
        store,
        call =>
          call.command === 'claude' ? Effect.succeed({ exitCode: 0, stdout: '{"loggedIn":true}' }) : install(call),
      );
      if (command._tag !== 'StandardCommand') return yield* Effect.die('Expected adapter command');
      const [entry] = command.args;
      assert.strictEqual(command.command, 'node');
      assert.notInclude(inspect(command.args), ENTRY('1.0.0'));
      assert.strictEqual(Redacted.isRedacted(entry) && Redacted.value(entry), ENTRY('1.0.0'));
    }),
  );

  it.effect('first download installs under runtime/<ver>, passes exact argv, and activates', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      const calls: Spawned[] = [];
      const outcome = yield* run(
        downloadProviderRuntime('claude-agent-acp', npm('1.0.0')),
        store,
        npmInstalls(store),
        calls,
      );
      assert.deepStrictEqual(outcome, { activated: true, version: '1.0.0' });
      assert.deepStrictEqual(calls.at(-1), {
        args: [
          'install',
          '--prefix',
          `${CLAUDE}/runtime/1.0.0`,
          '--omit=optional',
          '--ignore-scripts',
          '@agentclientprotocol/claude-agent-acp@1.0.0',
        ],
        command: 'npm',
      });
      const state = yield* run(readProviderRuntimeState(target), store, npmInstalls(store));
      assert.strictEqual(state._tag === 'Present' && state.document.active?.version, '1.0.0');
      const active = yield* run(resolveActiveRuntime('claude-agent-acp'), store, npmInstalls(store));
      assert.strictEqual(active.runtimeDir, `${CLAUDE}/runtime/1.0.0`);
    }),
  );

  it.effect('a later download is catalogued but does not replace the active runtime', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      yield* run(downloadProviderRuntime('claude-agent-acp', npm('1.0.0')), store, npmInstalls(store));
      const outcome = yield* run(downloadProviderRuntime('claude-agent-acp', npm('2.0.0')), store, npmInstalls(store));
      assert.deepStrictEqual(outcome, { activated: false, version: '2.0.0' });
      const state = yield* run(readProviderRuntimeState(target), store, npmInstalls(store));
      assert.strictEqual(state._tag === 'Present' && state.document.active?.version, '1.0.0');
      assert.deepStrictEqual(
        state._tag === 'Present' && state.document.catalog.map(entry => [entry.version, entry.state._tag]),
        [
          ['1.0.0', 'completed'],
          ['2.0.0', 'completed'],
        ],
      );
    }),
  );

  it.effect('non-zero npm exit fails, removes the destination, and leaves the active runtime unchanged', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      yield* run(downloadProviderRuntime('claude-agent-acp', npm('1.0.0')), store, npmInstalls(store));
      const error = yield* run(
        downloadProviderRuntime('claude-agent-acp', npm('2.0.0')),
        store,
        npmInstalls(store, { exitCode: 1 }),
      ).pipe(Effect.flip);
      assert.include(error.message, 'exit 1');
      assert.notInclude(error.message, 'npm ERR! boom');
      assert.isFalse([...store.keys()].some(key => key.startsWith(`${CLAUDE}/runtime/2.0.0`)));
      const state = yield* run(readProviderRuntimeState(target), store, npmInstalls(store));
      assert.deepStrictEqual(state._tag === 'Present' && state.document.catalog.map(entry => entry.version), ['1.0.0']);
      assert.strictEqual(state._tag === 'Present' && state.document.active?.version, '1.0.0');
    }),
  );

  it.effect('exit 0 without the adapter entry is a failure and never becomes installable', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      const error = yield* run(
        downloadProviderRuntime('claude-agent-acp', npm('1.0.0')),
        store,
        npmInstalls(store, { writeEntry: false }),
      ).pipe(Effect.flip);
      assert.include(error.message, 'missing');
      const state = yield* run(readProviderRuntimeState(target), store, npmInstalls(store));
      assert.strictEqual(state._tag === 'Present' && state.document.active, null);
      assert.deepStrictEqual(state._tag === 'Present' && state.document.catalog, []);
    }),
  );

  it.effect('spawn failure is a failure', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      const error = yield* downloadProviderRuntime('claude-agent-acp', npm('1.0.0')).pipe(
        Effect.provide(
          Layer.mergeAll(
            mapFsTestServices(store),
            Layer.succeed(
              ChildProcessSpawner.ChildProcessSpawner,
              ChildProcessSpawner.make(() =>
                Effect.fail(
                  PlatformError.systemError({
                    _tag: 'NotFound',
                    description: 'npm: not found',
                    method: 'spawn',
                    module: 'ChildProcess',
                  }),
                ),
              ),
            ),
          ),
        ),
        Effect.flip,
      );
      assert.include(error.message, 'npm not found');
      assert.isFalse([...store.keys()].some(key => key.startsWith(`${CLAUDE}/runtime/`)));
    }),
  );

  it.effect('without npm, Check and Download fail with install guidance and catalog nothing', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      const noNpm = (call: Spawned): Effect.Effect<SpawnResult, PlatformError.PlatformError> =>
        call.command === 'npm'
          ? Effect.fail(
              PlatformError.systemError({
                _tag: 'NotFound',
                description: 'npm: not found',
                method: 'spawn',
                module: 'ChildProcess',
              }),
            )
          : Effect.succeed({ exitCode: 0 });
      const check = yield* run(resolveLatestRuntime('claude-agent-acp'), store, noNpm).pipe(Effect.flip);
      assert.include(check.message, 'npm not found');
      assert.include(check.message, 'https://nodejs.org/en/download');
      const download = yield* run(downloadProviderRuntime('claude-agent-acp', npm('1.0.0')), store, noNpm).pipe(
        Effect.flip,
      );
      assert.include(download.message, 'npm not found');
      assert.isFalse(store.has(`${CLAUDE}/current.json`));
    }),
  );

  it.effect('an unreadable npm check keeps install guidance but never repeats the host error text', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      const secretPath = join('Users', 'operator', 'private', 'npm');
      const unreadable = (call: Spawned): Effect.Effect<SpawnResult, PlatformError.PlatformError> =>
        call.command === 'npm'
          ? Effect.fail(
              PlatformError.systemError({
                _tag: 'PermissionDenied',
                description: `refused ${secretPath}`,
                method: 'spawn',
                module: 'ChildProcess',
              }),
            )
          : Effect.succeed({ exitCode: 0 });
      const check = yield* run(resolveLatestRuntime('claude-agent-acp'), store, unreadable).pipe(Effect.flip);
      assert.include(check.message, 'npm could not be checked');
      assert.include(check.message, 'https://nodejs.org/en/download');
      assert.notInclude(check.message, secretPath);
    }),
  );

  it.effect('refuses a mismatched package at the host boundary', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      const calls: Spawned[] = [];
      const error = yield* run(
        downloadProviderRuntime('claude-agent-acp', { _tag: 'npm', package: 'left-pad', version: '1.0.0' }),
        store,
        npmInstalls(store),
        calls,
      ).pipe(Effect.flip);
      assert.include(error.message, 'Refusing');
      assert.deepStrictEqual(
        calls.filter(call => call.args[0] !== '--version'),
        [],
      );
    }),
  );
});

describe('managed providers', () => {
  it('are the launch targets with a runtime; Antigravity and Cursor run their CLIs directly', () => {
    assert.isFalse(isManagedProvider('antigravity-acp'));
    assert.isTrue(isManagedProvider('claude-agent-acp'));
    assert.isTrue(isManagedProvider('codex-acp'));
    assert.isFalse(isManagedProvider('cursor-acp'));
    expectTypeOf<ManagedProviderLaunchTarget>().toEqualTypeOf<'claude-agent-acp' | 'codex-acp'>();
  });
});

describe('provider runtime resolve, cleanup and launch', () => {
  it.effect('resolveLatestRuntime returns an exact validated npm descriptor', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      const calls: Spawned[] = [];
      const latest = yield* run(resolveLatestRuntime('claude-agent-acp'), store, npmInstalls(store), calls);
      assert.deepStrictEqual(latest, npm('2.0.0'));
      assert.deepStrictEqual(calls[1], {
        args: ['view', '@agentclientprotocol/claude-agent-acp@latest', 'version'],
        command: 'npm',
      });
    }),
  );

  it.effect('resolveLatestRuntime rejects non-semver output', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      const error = yield* run(resolveLatestRuntime('claude-agent-acp'), store, call =>
        Effect.succeed({ exitCode: 0, stdout: call.args[0] === '--version' ? '10.8.1' : 'not-a-version; rm -rf /' }),
      ).pipe(Effect.flip);
      assert.include(error.message, 'invalid version');
    }),
  );

  it.effect('startup cleanup removes interrupted attempts but keeps the active runtime', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      yield* run(downloadProviderRuntime('claude-agent-acp', npm('1.0.0')), store, npmInstalls(store));
      // An interrupted attempt: cataloged as downloading, directory half-written.
      const current = yield* run(readProviderRuntimeState(target), store, npmInstalls(store));
      if (current._tag !== 'Present') {
        return yield* Effect.die('expected Present');
      }
      yield* run(
        writeProviderRuntimeDocument(
          target,
          yield* Effect.fromResult(beginRuntimeAttempt(current.document, npm('2.0.0'))),
        ),
        store,
        npmInstalls(store),
      );
      store.set(`${CLAUDE}/runtime/2.0.0/partial`, { content: 'x', kind: 'file' });

      const failures = yield* run(cleanupProviderRuntimes('claude-agent-acp'), store, npmInstalls(store));
      assert.deepStrictEqual(failures, []);
      assert.isFalse([...store.keys()].some(key => key.includes('runtime/2.0.0')));
      assert.isTrue(store.has(ENTRY('1.0.0')));
      const state = yield* run(readProviderRuntimeState(target), store, npmInstalls(store));
      assert.deepStrictEqual(state._tag === 'Present' && state.document.catalog.map(entry => entry.version), ['1.0.0']);
    }),
  );

  it.effect('resolveActiveRuntime raises MissingLaunchPrerequisite with Download instructions', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      const missing = yield* run(resolveActiveRuntime('claude-agent-acp'), store, npmInstalls(store)).pipe(Effect.flip);
      assert.strictEqual(missing._tag, 'MissingLaunchPrerequisite');
      assert.include(missing.message, 'Settings > Providers');

      yield* run(downloadProviderRuntime('claude-agent-acp', npm('1.0.0')), store, npmInstalls(store));
      store.delete(ENTRY('1.0.0'));
      const incomplete = yield* run(resolveActiveRuntime('claude-agent-acp'), store, npmInstalls(store)).pipe(
        Effect.flip,
      );
      assert.include(incomplete.message, 'incomplete');
    }),
  );

  const legacyBinaryCatalog = (store: Map<string, MapFsEntry>) => {
    const file = store.get(`${CLAUDE}/current.json`);
    assert.strictEqual(file?.kind, 'file');
    const document = JSON.parse((file as { content: string }).content) as {
      catalog: { distribution: unknown }[];
    };
    for (const entry of document.catalog) {
      entry.distribution = {
        _tag: 'binary',
        archive: 'a.tgz',
        args: [],
        cmd: 'x',
        platform: 'darwin-arm64',
        sha256: '0',
        version: '1.0.0',
      };
    }
    store.set(`${CLAUDE}/current.json`, { content: JSON.stringify(document), kind: 'file' });
  };

  it.effect('a legacy binary descriptor is rejected at launch and reuse, never passes as complete', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      yield* run(downloadProviderRuntime('claude-agent-acp', npm('1.0.0')), store, npmInstalls(store));
      legacyBinaryCatalog(store);
      // The entry file is still on disk: a vacuous required-file check would accept it.
      assert.isTrue(store.has(ENTRY('1.0.0')));

      const launch = yield* run(resolveActiveRuntime('claude-agent-acp'), store, npmInstalls(store)).pipe(Effect.flip);
      assert.strictEqual(launch._tag, 'MissingLaunchPrerequisite');
      assert.include(launch.message, 'not a claude-agent-acp npm runtime');

      const reuse = yield* run(
        downloadProviderRuntime('claude-agent-acp', npm('1.0.0')),
        store,
        npmInstalls(store),
      ).pipe(Effect.flip);
      assert.include(reuse.message, 'does not match this provider');
    }),
  );

  it.effect('malformed current.json is an error, never treated as missing', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      store.set(`${CLAUDE}/current.json`, { content: '{oops', kind: 'file' });
      const error = yield* run(
        downloadProviderRuntime('claude-agent-acp', npm('1.0.0')),
        store,
        npmInstalls(store),
      ).pipe(Effect.flip);
      assert.include(error.message, 'Could not read provider state');
      assert.deepStrictEqual(store.get(`${CLAUDE}/current.json`), { content: '{oops', kind: 'file' });
    }),
  );
});

describe('provider runtime cleanup failure reporting', () => {
  it.effect('reports both errors, keeps a failed entry, and startup cleanup retries the deletion', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      store.set(`${CLAUDE}/runtime/1.0.0/leftover`, { content: 'x', kind: 'file' });
      const stuck = Layer.mergeAll(
        mapFsTestServices(store, { failRemoveUnder: [`${CLAUDE}/runtime/1.0.0`] }),
        spawnerLayer(npmInstalls(store, { exitCode: 1 }), []),
      );
      const error = yield* downloadProviderRuntime('claude-agent-acp', npm('1.0.0')).pipe(
        Effect.provide(stuck),
        Effect.flip,
      );
      assert.include(error.message, 'Permission denied');
      assert.include(error.message, 'also failed');

      const state = yield* run(readProviderRuntimeState(target), store, npmInstalls(store));
      assert.deepStrictEqual(
        state._tag === 'Present' && state.document.catalog.map(entry => [entry.version, entry.state._tag]),
        [['1.0.0', 'failed']],
      );
      assert.strictEqual(state._tag === 'Present' && state.document.active, null);

      // The directory is gone now; startup cleanup retries and drops the entry.
      const failures = yield* run(cleanupProviderRuntimes('claude-agent-acp'), store, npmInstalls(store));
      assert.deepStrictEqual(failures, []);
      const after = yield* run(readProviderRuntimeState(target), store, npmInstalls(store));
      assert.deepStrictEqual(after._tag === 'Present' && after.document.catalog, []);
    }),
  );

  it.effect('re-downloading a version left in pending-delete replaces the entry instead of defecting', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      yield* run(downloadProviderRuntime('claude-agent-acp', npm('1.0.0')), store, npmInstalls(store));
      yield* run(downloadProviderRuntime('claude-agent-acp', npm('2.0.0')), store, npmInstalls(store));
      const current = yield* run(readProviderRuntimeState(target), store, npmInstalls(store));
      if (current._tag !== 'Present') {
        return yield* Effect.die('expected Present');
      }
      yield* run(
        writeProviderRuntimeDocument(
          target,
          yield* Effect.fromResult(markRuntimePendingDelete(current.document, '2.0.0', 'EBUSY')),
        ),
        store,
        npmInstalls(store),
      );
      const outcome = yield* run(downloadProviderRuntime('claude-agent-acp', npm('2.0.0')), store, npmInstalls(store));
      assert.deepStrictEqual(outcome, { activated: false, version: '2.0.0' });
    }),
  );
});

describe('provider runtime install and remove', () => {
  const downloaded = (store: Map<string, MapFsEntry>) =>
    Effect.gen(function* () {
      yield* run(downloadProviderRuntime('claude-agent-acp', npm('1.0.0')), store, npmInstalls(store));
      yield* run(downloadProviderRuntime('claude-agent-acp', npm('2.0.0')), store, npmInstalls(store));
      yield* run(downloadProviderRuntime('claude-agent-acp', npm('3.0.0')), store, npmInstalls(store));
    });

  it.effect('Install activates the chosen version and deletes every superseded and never-activated directory', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      yield* downloaded(store);
      yield* run(activateDownloadedRuntime('claude-agent-acp', '3.0.0'), store, npmInstalls(store));
      const failures = yield* run(purgeSupersededRuntimes('claude-agent-acp'), store, npmInstalls(store));
      assert.deepStrictEqual(failures, []);
      assert.isTrue(store.has(ENTRY('3.0.0')));
      assert.isFalse([...store.keys()].some(key => key.includes('runtime/1.0.0') || key.includes('runtime/2.0.0')));
      const snapshot = yield* run(readRuntimeSnapshot('claude-agent-acp'), store, npmInstalls(store));
      assert.deepStrictEqual(snapshot, { active: '3.0.0', cleanupFailures: [], downloaded: [] });
    }),
  );

  it.effect('a second instance picks up the new current.json on its next resolve', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      yield* downloaded(store);
      const before = yield* run(resolveActiveRuntime('claude-agent-acp'), store, npmInstalls(store));
      assert.strictEqual(before.version, '1.0.0');
      yield* run(activateDownloadedRuntime('claude-agent-acp', '2.0.0'), store, npmInstalls(store));
      const after = yield* run(resolveActiveRuntime('claude-agent-acp'), store, npmInstalls(store));
      assert.strictEqual(after.version, '2.0.0');
    }),
  );

  it.effect('Install keeps a superseded directory that cannot be deleted in the catalog for startup retry', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      yield* downloaded(store);
      yield* run(activateDownloadedRuntime('claude-agent-acp', '3.0.0'), store, npmInstalls(store));
      const stuck = Layer.mergeAll(
        mapFsTestServices(store, { failRemoveUnder: [`${CLAUDE}/runtime/1.0.0`] }),
        spawnerLayer(npmInstalls(store), []),
      );
      const failures = yield* purgeSupersededRuntimes('claude-agent-acp').pipe(Effect.provide(stuck));
      assert.deepStrictEqual(
        failures.map(failure => failure.version),
        ['1.0.0'],
      );
      const snapshot = yield* run(readRuntimeSnapshot('claude-agent-acp'), store, npmInstalls(store));
      assert.deepStrictEqual(
        snapshot.cleanupFailures.map(failure => failure.version),
        ['1.0.0'],
      );
      const retried = yield* run(cleanupProviderRuntimes('claude-agent-acp'), store, npmInstalls(store));
      assert.deepStrictEqual(retried, []);
      const after = yield* run(readRuntimeSnapshot('claude-agent-acp'), store, npmInstalls(store));
      assert.deepStrictEqual(after.cleanupFailures, []);
    }),
  );

  it.effect(
    'Remove clears the active runtime and deletes every directory; the provider then has nothing to launch',
    () =>
      Effect.gen(function* () {
        const store = new Map<string, MapFsEntry>();
        yield* downloaded(store);
        yield* run(deactivateRuntime('claude-agent-acp'), store, npmInstalls(store));
        yield* run(purgeAllRuntimes('claude-agent-acp'), store, npmInstalls(store));
        assert.isFalse([...store.keys()].some(key => key.includes('/runtime/')));
        const snapshot = yield* run(readRuntimeSnapshot('claude-agent-acp'), store, npmInstalls(store));
        assert.deepStrictEqual(snapshot, { active: undefined, cleanupFailures: [], downloaded: [] });
        const missing = yield* run(resolveActiveRuntime('claude-agent-acp'), store, npmInstalls(store)).pipe(
          Effect.flip,
        );
        assert.include(missing.message, 'Settings > Providers');
      }),
  );

  it.effect('Install cannot activate an incomplete attempt', () =>
    Effect.gen(function* () {
      const store = new Map<string, MapFsEntry>();
      const error = yield* run(activateDownloadedRuntime('claude-agent-acp', '9.9.9'), store, npmInstalls(store)).pipe(
        Effect.flip,
      );
      assert.include(error.message, 'Invalid provider state transition');
    }),
  );
});
