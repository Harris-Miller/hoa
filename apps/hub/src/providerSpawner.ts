import { Effect, Layer } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

/**
 * The Hub's stderr is its persistent log, and Provider stderr is raw agent output that may hold private text. Every
 * Provider launch inherits stderr, so the Hub drops it instead. Captured (`pipe`) output is untouched.
 */
export const quietProviderStderr = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.map(ChildProcessSpawner.ChildProcessSpawner, host =>
    ChildProcessSpawner.make(command =>
      host.spawn(
        command._tag === 'StandardCommand' && command.options.stderr === 'inherit'
          ? ChildProcess.make(command.command, command.args, { ...command.options, stderr: 'ignore' })
          : command,
      ),
    ),
  ),
);
