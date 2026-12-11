import { PathState } from '@lib/context-services';
import type { PathStateValue } from '@lib/context-services';
import { Effect, Layer } from 'effect';

import type { IpcClient } from './protocol/ipcClient.ts';

/** `stat` failed because nothing is there (a missing path, or a file where a directory should be). */
const isAbsentError = (cause: unknown): boolean =>
  cause instanceof Error && /\b(ENOENT|ENOTDIR)\b/u.test(cause.message);

/**
 * VS Code webview Live for {@link PathState}: Host IPC `FsStat` (the extension's `fs.stat`, which throws). `FsExists`
 * would report a path the extension may not read (`EACCES`) as absent, so it is not used. Only `ENOENT`/`ENOTDIR` is absent.
 */
export const makePathStateLive = (client: IpcClient): Layer.Layer<PathState> =>
  Layer.succeed(PathState, {
    stateOf: (path: string) =>
      client.request({ _tag: 'FsStat', path }).pipe(
        Effect.map((): PathStateValue => 'present'),
        Effect.catch(cause => Effect.succeed<PathStateValue>(isAbsentError(cause) ? 'absent' : 'inaccessible')),
      ),
  });
