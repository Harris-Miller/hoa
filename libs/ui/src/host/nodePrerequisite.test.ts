import { assert, describe, it } from '@effect/vitest';
import { Effect, Fiber, Layer, Sink, Stream } from 'effect';
import * as PlatformError from 'effect/PlatformError';
import { ChildProcessSpawner } from 'effect/process';
import { TestClock } from 'effect/testing';

import { checkNodePrerequisite, checkNpmPrerequisite, isNodePrerequisiteMet } from './nodePrerequisite.ts';

type Probe = { readonly exitCode: number; readonly stdout: string } | 'missing' | 'spawn-error' | 'hang';

const spawner = (probes: Record<string, Probe>) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(command => {
      const name = (command as unknown as { readonly command: string }).command;
      const probe = probes[name] ?? 'missing';
      if (probe === 'missing' || probe === 'spawn-error') {
        return Effect.fail(
          PlatformError.systemError({
            _tag: probe === 'missing' ? 'NotFound' : 'Unknown',
            description: probe === 'missing' ? 'not found' : 'boom',
            method: 'spawn',
            module: 'ChildProcess',
          }),
        );
      }
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          all: Stream.empty,
          exitCode: probe === 'hang' ? Effect.never : Effect.succeed(ChildProcessSpawner.ExitCode(probe.exitCode)),
          exitStatus:
            probe === 'hang'
              ? Effect.never
              : Effect.succeed(ChildProcessSpawner.ExitCode(probe.exitCode)).pipe(
                  Effect.map(code => ({ _tag: 'Exited' as const, code })),
                ),
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          pid: ChildProcessSpawner.ProcessId(1),
          stderr: Stream.empty,
          stdin: Sink.drain,
          stdout: Stream.make(new TextEncoder().encode(probe === 'hang' ? '' : probe.stdout)),
          unref: Effect.succeed(Effect.void),
        }),
      );
    }),
  );

const check = (probes: Record<string, Probe>) => checkNodePrerequisite().pipe(Effect.provide(spawner(probes)));
const checkNpm = (probes: Record<string, Probe>) => checkNpmPrerequisite().pipe(Effect.provide(spawner(probes)));

describe('checkNodePrerequisite', () => {
  it.effect('passes with node >= 22.16 without npm: only Node gates startup', () =>
    Effect.gen(function* () {
      const result = yield* check({ node: { exitCode: 0, stdout: 'v22.16.0\n' } });
      assert.isTrue(isNodePrerequisiteMet(result));
      assert.deepStrictEqual(result.node, { _tag: 'Ok', version: '22.16.0' });
    }),
  );

  it.effect('needs node:sqlite backup(): 22.16+, 23.10+ or 24+; 22.15, 23.7 and 20 are too old', () =>
    Effect.gen(function* () {
      const status = (stdout: string) => check({ node: { exitCode: 0, stdout } });

      for (const tooOld of ['v22.15.9', 'v23.0.0', 'v23.7.0', 'v23.9.9', 'v21.7.3']) {
        const result = yield* status(tooOld);
        assert.strictEqual(result.node._tag, 'TooOld', tooOld);
        assert.isFalse(isNodePrerequisiteMet(result));
      }
      for (const supported of ['v22.16.0', 'v22.20.1', 'v23.10.0', 'v24.0.0', 'v26.14.0']) {
        assert.isTrue(isNodePrerequisiteMet(yield* status(supported)), supported);
      }
    }),
  );

  it.effect('distinguishes too-old node, invalid output, missing node and spawn failure', () =>
    Effect.gen(function* () {
      const old = yield* check({ node: { exitCode: 0, stdout: 'v20.11.0' } });
      assert.isFalse(isNodePrerequisiteMet(old));
      assert.deepStrictEqual(old.node, { _tag: 'TooOld', version: '20.11.0' });

      const garbage = yield* check({ node: { exitCode: 0, stdout: 'hello' } });
      assert.deepStrictEqual(garbage.node, { _tag: 'InvalidOutput', output: 'hello' });

      assert.deepStrictEqual((yield* check({})).node, { _tag: 'Missing' });
      assert.strictEqual((yield* check({ node: 'spawn-error' })).node._tag, 'CheckFailed');
    }),
  );

  it.effect('checkNpmPrerequisite reports the npm statuses managed runtimes need', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* checkNpm({ npm: { exitCode: 0, stdout: '10.8.1\n' } }), {
        _tag: 'Ok',
        version: '10.8.1',
      });
      assert.deepStrictEqual(yield* checkNpm({}), { _tag: 'Missing' });
      assert.deepStrictEqual(yield* checkNpm({ npm: { exitCode: 3, stdout: '' } }), {
        _tag: 'NonZeroExit',
        exitCode: 3,
      });
    }),
  );

  it.effect('a hung probe times out instead of blocking bootstrap', () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(check({ node: 'hang' }));
      yield* TestClock.adjust('11 seconds');
      const result = yield* Fiber.join(fiber);
      assert.deepStrictEqual(result.node, { _tag: 'TimedOut' });
      assert.isFalse(isNodePrerequisiteMet(result));
    }),
  );
});
