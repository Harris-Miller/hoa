import { join } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { OS } from '@lib/context-services';
import { Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { layer as posixPathLayer } from 'effect/Path';
import { ChildProcessSpawner } from 'effect/process';

import { makeAcpLaunchCommand } from './acpLaunchCommand.ts';

/** Any PATH or sign-in probe would touch the filesystem or spawn a process: both die, so the test proves none run. */
const services = (env: Readonly<Record<string, string>>) =>
  Layer.mergeAll(
    posixPathLayer,
    layerNoop({}),
    Layer.succeed(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make(() => Effect.die('no spawn')),
    ),
    Layer.succeed(OS, {
      arch: () => 'arm64',
      cwd: () => '/work',
      env: () => env,
      homedir: () => '/home/operator',
      platform: () => 'linux',
    }),
  );

describe('makeAcpLaunchCommand mock-acp', () => {
  const mockEntry = join('repo', 'libs', 'mock-acp-agent', 'src', 'main.ts');
  it.effect('spawns node on the configured mock entry without PATH or sign-in probes', () =>
    Effect.gen(function* () {
      const command = yield* makeAcpLaunchCommand('mock-acp');
      assert.strictEqual(command._tag, 'StandardCommand');
      if (command._tag === 'StandardCommand') {
        assert.strictEqual(command.command, 'node');
        assert.deepStrictEqual(command.args, [mockEntry]);
      }
    }).pipe(Effect.provide(services({ HOA_MOCK_ACP_ENTRY: mockEntry }))),
  );

  it.effect('fails with a clear error when the mock entry is not configured', () =>
    Effect.gen(function* () {
      const error = yield* makeAcpLaunchCommand('mock-acp').pipe(Effect.flip);
      assert.include(error.message, 'HOA_MOCK_ACP_ENTRY');
    }).pipe(Effect.provide(services({}))),
  );
});
