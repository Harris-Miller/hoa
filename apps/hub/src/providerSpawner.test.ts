import { join, win32 } from 'node:path';
import { execPath } from 'node:process';
import { inspect } from 'node:util';

import { NodeServices } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { OS } from '@lib/context-services';
import { OSLive } from '@lib/context-services-node';
import { makeAcpLaunchCommand } from '@lib/orchestration/harness/acpLaunchCommand';
import { runCapturedProcess } from '@lib/orchestration/harness/runCapturedProcess';
import { Context, Effect, Layer, Redacted, Sink, Stream } from 'effect';
import { FileSystem, layerNoop } from 'effect/FileSystem';
import { Path, layer as posixPathLayer } from 'effect/Path';
import { badArgument, systemError } from 'effect/PlatformError';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import { providerSpawner } from './providerSpawner.ts';

describe('providerSpawner', () => {
  it.effect.each([
    { method: 'spawn', reason: 'PermissionDenied' },
    { method: 'exitCode', reason: 'PermissionDenied' },
    { method: 'spawn', reason: 'BadArgument' },
  ] as const)('sanitizes Unix npm $method errors with reason $reason', ({ method, reason }) =>
    Effect.gen(function* () {
      const prefix = join('private home', 'adapter');
      const details = { module: 'ChildProcess', method, description: prefix };
      const failure = Effect.fail(
        reason === 'BadArgument' ? badArgument(details) : systemError({ ...details, _tag: reason }),
      );
      const host = Layer.mergeAll(
        posixPathLayer,
        layerNoop({}),
        Layer.succeed(OS, {
          arch: () => 'arm64',
          cwd: () => '',
          env: () => ({}),
          homedir: () => '',
          platform: () => 'darwin',
        }),
        Layer.succeed(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make(command => {
            if (command._tag !== 'StandardCommand') return Effect.die('Expected structured npm argv');
            assert.strictEqual(command.command, 'npm');
            assert.deepStrictEqual(command.args, ['install', '--prefix', prefix]);
            return method === 'spawn'
              ? failure
              : Effect.succeed(
                  ChildProcessSpawner.makeHandle({
                    all: Stream.empty,
                    exitCode: failure,
                    exitStatus: failure,
                    getInputFd: () => Sink.drain,
                    getOutputFd: () => Stream.empty,
                    isRunning: Effect.succeed(false),
                    kill: () => Effect.void,
                    pid: ChildProcessSpawner.ProcessId(1),
                    stderr: Stream.empty,
                    stdin: Sink.drain,
                    stdout: Stream.empty,
                    unref: Effect.succeed(Effect.void),
                  }),
                );
          }),
        ),
      );
      const error = yield* runCapturedProcess('npm', ['install', '--prefix', prefix]).pipe(
        Effect.flip,
        Effect.provide(providerSpawner.pipe(Layer.provideMerge(host))),
      );
      assert.strictEqual(error.reason._tag, reason);
      assert.notInclude(inspect(error), 'private home');
    }),
  );

  it.effect('drops inherited stderr and leaves captured stderr alone', () =>
    Effect.gen(function* () {
      const seen: unknown[] = [];
      const host = Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(command => {
          if (command._tag === 'StandardCommand') seen.push(command.options.stderr);
          return Effect.die('not spawned');
        }),
      );
      const spawn = (stderr: 'inherit' | 'pipe') =>
        Effect.scoped(ChildProcess.make('node', [], { stderr })).pipe(Effect.exit);
      yield* Effect.all([spawn('inherit'), spawn('pipe')]).pipe(
        Effect.provide(providerSpawner.pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, OSLive, host)))),
      );
      assert.deepStrictEqual(seen, ['ignore', 'pipe']);
    }),
  );
});

it.effect.each(['npm-cli.js', 'npm-shim.js'])('runs Windows npm operations through %s with structured argv', script =>
  Effect.scoped(
    Effect.gen(function* () {
      const install = win32.join('C:\\', 'Program Files', 'nodejs');
      const otherPath = win32.join('C:\\', 'other');
      const prefix = win32.join('C:\\', 'HOA Runtimes & Tools', 'adapter');
      const node = win32.join(install, 'node.exe');
      const npmCmd = win32.join(install, 'npm.cmd');
      const entry = win32.join(install, 'node_modules', 'npm', 'bin', script);
      const files = new Set([npmCmd, entry]);
      if (script === 'npm-cli.js') files.add(node);
      const calls: ChildProcess.StandardCommand[] = [];
      const posixPath = Context.get(yield* Layer.build(posixPathLayer), Path);
      const host = Layer.mergeAll(
        Layer.succeed(OS, {
          arch: () => 'x64',
          cwd: () => install,
          env: () => ({ Path: `${otherPath};${install}` }),
          homedir: () => install,
          platform: () => 'win32',
        }),
        Layer.succeed(Path, { ...posixPath, ...win32 }),
        layerNoop({ exists: file => Effect.succeed(files.has(file)) }),
        Layer.succeed(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make(command => {
            if (command._tag === 'StandardCommand') calls.push(command);
            return Effect.fail(
              systemError({ _tag: 'PermissionDenied', module: 'ChildProcess', method: 'spawn', description: prefix }),
            );
          }),
        ),
      );
      const operations = [
        ['--version'],
        ['view', 'package@latest', 'version'],
        ['install', '--prefix', prefix, 'package@1.0.0'],
      ];
      for (const args of operations) {
        const error = yield* runCapturedProcess('npm', args).pipe(
          Effect.flip,
          Effect.provide(providerSpawner.pipe(Layer.provideMerge(host))),
        );
        assert.strictEqual(error.reason._tag, 'PermissionDenied');
        assert.notInclude(error.message, prefix);
        assert.notInclude(inspect(error), inspect(prefix).slice(1, -1));
      }
      const expected =
        script === 'npm-cli.js' ? { command: node, args: [entry] } : { command: 'node.exe', args: [entry, 'npm'] };
      assert.deepStrictEqual(
        calls.map(call => ({
          command: call.command,
          args: call.args.map(arg => (Redacted.isRedacted(arg) ? Redacted.value(arg) : arg)),
        })),
        operations.map(args => ({ command: expected.command, args: [...expected.args, ...args] })),
      );
      assert.isTrue(calls.every(call => call.options.shell === false));
    }),
  ),
);

it.live('preserves Cursor credentials in native argv and masks them on spawn failure', () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const host = yield* OS;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'hoa-provider-spawn-' });
    yield* fs.writeFileString(join(dir, host.platform() === 'win32' ? 'cursor-agent.exe' : 'cursor-agent'), '');
    const apiKey = 'synthetic-api-key';
    const authToken = 'synthetic-auth-token';
    const command = yield* makeAcpLaunchCommand('cursor-acp').pipe(
      Effect.provideService(OS, {
        ...host,
        env: () => ({ PATH: dir, CURSOR_API_KEY: apiKey, CURSOR_AUTH_TOKEN: authToken }),
      }),
    );
    // Substitute Node for the native binary so the test can observe argv without running Cursor.
    const checkArgv = `process.exit(JSON.stringify(process.argv.slice(1)) ===
      JSON.stringify(['--api-key', process.env.TEST_KEY, '--auth-token', process.env.TEST_TOKEN, 'acp']) ? 0 : 1)`;
    const valid = ChildProcess.make(execPath, ['-e', checkArgv, '--', ...command.args], {
      ...command.options,
      env: { TEST_KEY: apiKey, TEST_TOKEN: authToken },
    });
    assert.strictEqual(yield* ChildProcessSpawner.ChildProcessSpawner.use(spawner => spawner.exitCode(valid)), 0);

    const missing = ChildProcess.make(join(dir, 'missing.exe'), command.args, command.options);
    const error = yield* Effect.scoped(missing).pipe(Effect.flip);
    assert.include(error.message, '<redacted>');
    assert.notInclude(error.message, apiKey);
    assert.notInclude(error.message, authToken);
    assert.notInclude(inspect(error), apiKey);
    assert.notInclude(inspect(error), authToken);
  }).pipe(Effect.provide(providerSpawner.pipe(Layer.provideMerge(Layer.merge(NodeServices.layer, OSLive))))),
);
