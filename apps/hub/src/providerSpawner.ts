import { OS } from '@lib/context-services';
import { findExecutableOnPath } from '@lib/orchestration/harness/findExecutableOnPath';
import { Effect, Layer, Option, Redacted } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { badArgument, systemError } from 'effect/PlatformError';
import type { PlatformError } from 'effect/PlatformError';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

const windowsNpmCommand = Effect.fnUntraced(function* (command: ChildProcess.StandardCommand) {
  const npm = yield* findExecutableOnPath('npm');
  if (Option.isNone(npm)) {
    return yield* systemError({
      _tag: 'NotFound',
      module: 'ChildProcess',
      method: 'spawn',
      description: 'npm not found on PATH',
    });
  }
  const options = { ...command.options, shell: false } as const;
  if (npm.value.toLowerCase().endsWith('.exe')) {
    return ChildProcess.make(npm.value, command.args, options);
  }

  // The Windows npm launcher is a batch file. Run its installed JS entry with argv so paths and
  // arguments never pass through cmd.exe.
  const fs = yield* FileSystem;
  const path = yield* Path;
  const dir = path.dirname(npm.value);
  const node = path.join(dir, 'node.exe');
  const bin = path.join(dir, 'node_modules', 'npm', 'bin');
  const shim = path.join(bin, 'npm-shim.js');
  const hasShim = yield* fs.exists(shim);
  const entry = hasShim ? shim : path.join(bin, 'npm-cli.js');
  if (!hasShim && !(yield* fs.exists(entry))) {
    return yield* systemError({
      _tag: 'NotFound',
      module: 'ChildProcess',
      method: 'spawn',
      description: 'npm JavaScript entry not found beside the npm launcher',
    });
  }
  const executable = (yield* fs.exists(node)) ? node : 'node.exe';
  const entryArgs = hasShim ? [Redacted.make(entry), 'npm'] : [Redacted.make(entry)];
  return ChildProcess.make(executable, [...entryArgs, ...command.args], options);
});

const npmProcessError = (method: 'spawn' | 'exitCode', error: PlatformError) => {
  const details = {
    module: 'ChildProcess',
    method,
    description: method === 'spawn' ? 'Could not start npm' : 'Could not read the npm exit code',
  };
  return error.reason._tag === 'BadArgument'
    ? badArgument(details)
    : systemError({ ...details, _tag: error.reason._tag });
};

/**
 * The Hub's stderr is its persistent log, and Provider stderr is raw agent output that may hold private text.
 * Drop inherited stderr while leaving captured output available to callers.
 */
export const providerSpawner = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.gen(function* () {
    const host = yield* ChildProcessSpawner.ChildProcessSpawner;
    const services = yield* Effect.context<OS | FileSystem | Path>();
    const windows = (yield* OS).platform() === 'win32';
    return ChildProcessSpawner.make(command => {
      if (command._tag !== 'StandardCommand') return host.spawn(command);
      const quiet =
        command.options.stderr === 'inherit'
          ? ChildProcess.make(command.command, command.args, { ...command.options, stderr: 'ignore' })
          : command;
      if (quiet.command !== 'npm') return host.spawn(quiet);
      return (windows ? windowsNpmCommand(quiet) : Effect.succeed(quiet)).pipe(
        Effect.flatMap(resolved => host.spawn(resolved)),
        Effect.mapError(error => npmProcessError('spawn', error)),
        Effect.map(handle =>
          ChildProcessSpawner.makeHandle({
            ...handle,
            exitCode: handle.exitCode.pipe(Effect.mapError(error => npmProcessError('exitCode', error))),
          }),
        ),
        Effect.provide(services),
      );
    });
  }),
);
