/** Test setup: a `ChildProcessSpawner` answering `git rev-parse` per cwd, so worktree ownership is tested without a real git. */
import { Effect, Layer, Sink, Stream } from 'effect';
import * as PlatformError from 'effect/PlatformError';
import { ChildProcessSpawner } from 'effect/process';

/** What git reports for a directory, or why it cannot: `'missing'` = git not installed, `'not-a-repo'` = exit 128. */
export type FakeGitAnswer =
  | { readonly commonDir: string; readonly prefix?: string; readonly topLevel: string }
  | 'missing'
  | 'not-a-repo';

const handle = (stdout: string, exit: number) =>
  ChildProcessSpawner.makeHandle({
    all: Stream.empty,
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exit)),
    exitStatus: Effect.succeed({ _tag: 'Exited' as const, code: ChildProcessSpawner.ExitCode(exit) }),
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    pid: ChildProcessSpawner.ProcessId(1),
    stderr: Stream.empty,
    stdin: Sink.drain,
    stdout: Stream.make(new TextEncoder().encode(stdout)),
    unref: Effect.succeed(Effect.void),
  });

/**
 * Every directory this fake does not list is not a repo. `calls` records the cwd of each spawn. `worktreeLists` is the
 * `git worktree list --porcelain` stdout per cwd; a cwd without one answers exit 128.
 */
export const fakeGit = (
  answers: Readonly<Record<string, FakeGitAnswer>>,
  calls: string[] = [],
  worktreeLists: Readonly<Record<string, string>> = {},
) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(command => {
      const { args, options } = command as unknown as {
        readonly args: readonly string[];
        readonly options: { readonly cwd: string };
      };
      const { cwd } = options;
      calls.push(cwd);
      if (args[0] === 'worktree') {
        const listed = worktreeLists[cwd];
        return Effect.succeed(listed === undefined ? handle('', 128) : handle(listed, 0));
      }
      const answer = answers[cwd] ?? 'not-a-repo';
      if (answer === 'missing') {
        return Effect.fail(
          PlatformError.systemError({
            _tag: 'NotFound',
            description: 'git not found',
            method: 'spawn',
            module: 'ChildProcess',
          }),
        );
      }
      return Effect.succeed(
        answer === 'not-a-repo'
          ? handle('', 128)
          : handle(`${answer.commonDir}\n${answer.topLevel}\n${answer.prefix ?? ''}\n`, 0),
      );
    }),
  );
