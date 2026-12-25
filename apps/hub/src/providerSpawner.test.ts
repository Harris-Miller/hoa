import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import { quietProviderStderr } from './providerSpawner.ts';

describe('quietProviderStderr', () => {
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
        Effect.provide(quietProviderStderr.pipe(Layer.provideMerge(host))),
      );
      assert.deepStrictEqual(seen, ['ignore', 'pipe']);
    }),
  );
});
