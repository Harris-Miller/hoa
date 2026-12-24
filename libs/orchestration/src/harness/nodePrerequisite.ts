/**
 * Global Node (>= 22.16, see below) prerequisite for the hub and adapter launches, and npm for managed provider runtime
 * downloads. Pre-alpha: we rely on the user's own install. Only Node gates startup; npm is enforced where a managed
 * runtime is resolved or installed (`providerRuntime.ts`), so native-CLI providers such as Antigravity work without it.
 */
import { Effect, Option, Schema } from 'effect';
import type { PlatformError } from 'effect/PlatformError';
import type { ChildProcessSpawner } from 'effect/process';

import { runCapturedProcess } from './runCapturedProcess.ts';

/**
 * The hub's state database needs `node:sqlite`'s `backup()` and the `DatabaseSync` `timeout` option: added in 22.16 and,
 * on the odd 23 line, in 23.8 and 23.10; every 24+ has both. A Node outside that fails when the hub loads the driver.
 */
export const MIN_NODE_VERSION_LABEL = '22.16';

/** The requirement as a user reads it in the "too old" line. */
export const NODE_VERSION_REQUIREMENT = '22.16 or later (on 23.x, 23.10 or later)';

/** Bound each probe so a hung shim can never block app bootstrap forever. */
const CHECK_TIMEOUT = '10 seconds' as const;

const isSupportedNodeVersion = (major: number, minor: number): boolean =>
  major > 23 || (major === 23 && minor >= 10) || (major === 22 && minor >= 16);

export type ToolStatus =
  | { readonly _tag: 'CheckFailed'; readonly message: string }
  | { readonly _tag: 'InvalidOutput'; readonly output: string }
  | { readonly _tag: 'Missing' }
  | { readonly _tag: 'NonZeroExit'; readonly exitCode: number }
  | { readonly _tag: 'Ok'; readonly version: string }
  | { readonly _tag: 'TimedOut' }
  | { readonly _tag: 'TooOld'; readonly version: string };

export type NodePrerequisite = {
  readonly node: ToolStatus;
};

export const isNodePrerequisiteMet = ({ node }: NodePrerequisite): boolean => node._tag === 'Ok';

/** `node --version` / `npm --version` output: optional `v`, then `major.minor.patch…`. */
const decodeToolVersion = Schema.decodeUnknownOption(
  Schema.TemplateLiteralParser([Schema.Literals(['v', '']), Schema.Int, '.', Schema.Int, '.', Schema.String]),
);

const isMissingExecutable = (error: PlatformError): boolean =>
  error.reason._tag === 'NotFound' || /not found|ENOENT|No such file|program not allowed/i.test(error.message);

const probe = (
  command: 'node' | 'npm',
  enforceMinNodeVersion: boolean,
): Effect.Effect<ToolStatus, never, ChildProcessSpawner.ChildProcessSpawner> =>
  runCapturedProcess(command, ['--version']).pipe(
    Effect.timeoutOption(CHECK_TIMEOUT),
    Effect.map((result): ToolStatus => {
      if (result._tag === 'None') {
        return { _tag: 'TimedOut' };
      }
      const { exitCode, stdout } = result.value;
      if (exitCode !== 0) {
        return { _tag: 'NonZeroExit', exitCode };
      }
      const output = stdout.trim();
      const parsed = decodeToolVersion(output);
      if (Option.isNone(parsed)) {
        return { _tag: 'InvalidOutput', output: output.slice(0, 200) };
      }
      const [prefix, major, , minor] = parsed.value;
      const version = output.slice(prefix.length);
      return enforceMinNodeVersion && !isSupportedNodeVersion(major, minor)
        ? { _tag: 'TooOld', version }
        : { _tag: 'Ok', version };
    }),
    Effect.catch(error =>
      Effect.succeed<ToolStatus>(
        isMissingExecutable(error) ? { _tag: 'Missing' } : { _tag: 'CheckFailed', message: error.message },
      ),
    ),
  );

/** Probe `node --version`. Never fails: every outcome is a typed status. */
export const checkNodePrerequisite = Effect.fn('checkNodePrerequisite')(function* () {
  return { node: yield* probe('node', true) } satisfies NodePrerequisite;
});

/** Probe `npm --version`, for managed provider runtime downloads. Never fails: every outcome is a typed status. */
export const checkNpmPrerequisite = Effect.fn('checkNpmPrerequisite')(function* () {
  return yield* probe('npm', false);
});

/** Human text for one tool, for the blocking modal. */
export const describeToolStatus = (name: string, status: ToolStatus): string => {
  switch (status._tag) {
    case 'Ok':
      return `${name} ${status.version}`;
    case 'Missing':
      return `${name} not found`;
    case 'TooOld':
      return `${name} ${status.version} is too old (need ${NODE_VERSION_REQUIREMENT})`;
    case 'InvalidOutput':
      return `${name} reported an unrecognised version`;
    case 'NonZeroExit':
      return `${name} exited ${String(status.exitCode)}`;
    case 'TimedOut':
      return `${name} timed out`;
    case 'CheckFailed':
      return `${name} could not be checked: ${status.message}`;
  }
};
