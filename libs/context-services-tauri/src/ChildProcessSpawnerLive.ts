/**
 * Tauri-backed `ChildProcessSpawner` via `@tauri-apps/plugin-shell`.
 *
 * Bridges Effect's stdin Sink / stdout+stderr Streams to Tauri `Command` events
 * and `Child.write` / `Child.kill`. Piped commands are not supported.
 * `extendEnv` merges host env from {@link OS}.env.
 *
 * Spawned PIDs are registered with the Tauri host (`track_child_process`) so a
 * WebView reload can reap orphans whose Effect finalizers never ran.
 */
import { mapSpawnError, openQueuedChildProcessStdio, OS } from '@lib/context-services';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Command } from '@tauri-apps/plugin-shell';
import { Effect, Layer, Redacted } from 'effect';
import * as PlatformError from 'effect/PlatformError';
import { ChildProcessSpawner } from 'effect/process';
import type { Command as EffectCommand } from 'effect/process/ChildProcess';

import { bundledNodeSpawnFor, isBundledNodeCommand } from './bundledNode.ts';
import type { BundledNodePaths } from './bundledNode.ts';
import { npmScopeNameFor } from './mapNpmScope.ts';

const trackChildProcess = (pid: number): void => {
  invoke('track_child_process', { pid }).then(
    () => undefined,
    () => undefined,
  );
};

const untrackChildProcess = (pid: number): void => {
  invoke('untrack_child_process', { pid }).then(
    () => undefined,
    () => undefined,
  );
};

/**
 * Normalize Tauri shell stdout/stderr payloads to `Uint8Array`.
 * With `encoding: 'raw'`, IPC delivers `number[]` (not `Uint8Array`).
 */
const encodeChunk = (chunk: unknown): Uint8Array => {
  if (typeof chunk === 'string') {
    return new TextEncoder().encode(chunk);
  }
  if (chunk instanceof Uint8Array) {
    return chunk;
  }
  if (chunk instanceof ArrayBuffer) {
    return new Uint8Array(chunk);
  }
  if (ArrayBuffer.isView(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (Array.isArray(chunk)) {
    return Uint8Array.from(chunk as unknown[]);
  }
  throw new TypeError(`Unsupported shell IO chunk: ${Object.prototype.toString.call(chunk)}`);
};

/** Logical name of the Antigravity ACP server (`ANTIGRAVITY_ACP_SPAWN_NAME` in `@lib/hoa-home`). */
const ANTIGRAVITY_SPAWN_NAME = 'agy_acp_server';

type ProviderEvent =
  | { readonly data: { readonly code: number }; readonly event: 'exit' }
  | { readonly data: unknown; readonly event: 'stderr' | 'stdout' };

const toEnv = (options: Extract<EffectCommand, { readonly _tag: 'StandardCommand' }>['options']) => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value !== undefined) {
      env[key] = Redacted.isRedacted(value) ? Redacted.value(value) : value;
    }
  }
  return env;
};

/**
 * Spawn through a constrained Rust command that streams stdio and exit over a Channel; kill goes through the tracked
 * process-tree kill. The Rust side, never the webview, decides what runs (no shell scope grants these commands).
 */
const spawnOverChannel = Effect.fnUntraced(function* (rustCommand: string, payload: Record<string, unknown>) {
  const stdio = yield* openQueuedChildProcessStdio();
  const channel = new Channel<ProviderEvent>();
  channel.onmessage = message => {
    try {
      switch (message.event) {
        case 'stdout':
          stdio.onStdoutChunk(encodeChunk(message.data));
          break;
        case 'stderr':
          stdio.onStderrChunk(encodeChunk(message.data));
          break;
        case 'exit':
          stdio.onExit(message.data.code);
          break;
      }
    } catch (cause) {
      stdio.onStdoutFail(cause);
    }
  };
  const pid = yield* Effect.tryPromise({
    catch: cause => mapSpawnError('spawn', cause),
    try: () => invoke<number>(rustCommand, { ...payload, onEvent: channel }),
  }).pipe(Effect.tapError(error => Effect.logError('Constrained spawn failed', rustCommand, error.message)));
  return yield* stdio.finalize({
    kill: Effect.tryPromise({
      catch: cause => mapSpawnError('kill', cause),
      try: () => invoke('kill_tracked_process_tree', { pid }),
    }).pipe(Effect.asVoid),
    pid,
    writeStdin: chunk =>
      Effect.tryPromise({
        catch: cause => mapSpawnError('stdin', cause),
        try: () => invoke('write_provider_stdin', { data: Array.from(chunk), pid }),
      }).pipe(Effect.asVoid),
  });
});

/** Antigravity: the Rust command reads the active runtime's command and arguments from `current.json` itself. */
const spawnAntigravityProvider = Effect.fnUntraced(function* (
  command: Extract<EffectCommand, { readonly _tag: 'StandardCommand' }>,
) {
  yield* Effect.logInfo('Spawning Antigravity provider');
  return yield* spawnOverChannel('spawn_antigravity_provider', { env: toEnv(command.options) });
});

const spawnStandard = Effect.fnUntraced(
  function* (
    command: Extract<EffectCommand, { readonly _tag: 'StandardCommand' }>,
    hostEnv: Readonly<Record<string, string>>,
    bundledNode: BundledNodeLookup,
  ) {
    const displayArgs = command.args.map(arg => (Redacted.isRedacted(arg) ? '<redacted>' : arg)).join(' ');
    yield* Effect.logInfo('Spawning child process', Redacted.make(`${command.command} ${displayArgs}`));

    const envEntries = command.options.env ?? {};
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(envEntries)) {
      if (value !== undefined) {
        env[key] = Redacted.isRedacted(value) ? Redacted.value(value) : value;
      }
    }
    if (command.options.extendEnv === true) {
      for (const [key, value] of Object.entries(hostEnv)) {
        if (!(key in env)) {
          env[key] = value;
        }
      }
    }

    const args = command.args.map(arg => (Redacted.isRedacted(arg) ? Redacted.value(arg) : arg));

    const spawnOptions = {
      cwd: command.options.cwd,
      encoding: 'raw',
      ...(Object.keys(env).length > 0 ? { env } : {}),
    } as const;
    // `npm` is spawned only as one of the three provider operations, each with its own pinned scope.
    const scopeName = command.command === 'npm' ? npmScopeNameFor(args) : command.command;
    if (scopeName === undefined) {
      return yield* PlatformError.badArgument({
        description: `Refusing to spawn npm with arguments outside the provider operations: ${displayArgs}`,
        method: 'spawn',
        module: 'ChildProcess',
      });
    }
    // Only `node` / `npm` depend on the Bundled Node. Other commands (fd, claude, …) must not fail on its absence, or
    // a missing sidecar would surface as e.g. the fd gate instead of the reinstall dialog.
    const spawnPlan = isBundledNodeCommand(command.command)
      ? bundledNodeSpawnFor(yield* bundledNode, command.command)
      : ('passthrough' as const);
    // Packaged build: `node` / `npm` run on the Bundled Node (ADR 0028), never a system Node. Only the constrained
    // Rust command may start it: the webview has no shell scope for the sidecar, and Rust re-vets the arguments.
    if (spawnPlan === 'bundled') {
      yield* Effect.logInfo('Spawning on the Bundled Node');
      return yield* spawnOverChannel('spawn_bundled_node', {
        args,
        command: command.command,
        cwd: command.options.cwd,
        env,
      });
    }
    const tauriCommand = Command.create(scopeName, args, spawnOptions);

    const stdio = yield* openQueuedChildProcessStdio();
    const trackedPid = { current: undefined as number | undefined };

    tauriCommand.on('close', payload => {
      if (trackedPid.current !== undefined) {
        untrackChildProcess(trackedPid.current);
        trackedPid.current = undefined;
      }
      const code = payload.code ?? (payload.signal !== null ? 1 : 0);
      stdio.onExit(code);
    });

    tauriCommand.on('error', message => {
      if (trackedPid.current !== undefined) {
        untrackChildProcess(trackedPid.current);
        trackedPid.current = undefined;
      }
      stdio.onSpawnError(new Error(message));
    });

    // Sync offers so chunks land before close's Queue.end (avoids post-exit sleep hacks).
    tauriCommand.stdout.on('data', (data: number[] | Uint8Array) => {
      try {
        stdio.onStdoutChunk(encodeChunk(data));
      } catch (cause) {
        stdio.onStdoutFail(cause);
      }
    });

    tauriCommand.stderr.on('data', (data: number[] | Uint8Array) => {
      try {
        stdio.onStderrChunk(encodeChunk(data));
      } catch (cause) {
        stdio.onStderrFail(cause);
      }
    });

    const child = yield* Effect.tryPromise({
      catch: cause => mapSpawnError('spawn', cause),
      try: () => tauriCommand.spawn(),
    }).pipe(Effect.tapError(error => Effect.logError('Child spawn failed', error.message)));

    trackedPid.current = child.pid;
    trackChildProcess(child.pid);
    yield* Effect.logInfo('Child process spawned', { command: Redacted.make(command.command), pid: child.pid });

    return yield* stdio.finalize({
      kill: Effect.gen(function* () {
        yield* Effect.logInfo('Killing child process', { pid: child.pid });
        // Tree kill first (needs the tracked pid); falls back to the plain kill below on failure / non-unix.
        yield* Effect.promise(() =>
          invoke('kill_tracked_process_tree', { pid: child.pid }).then(
            () => undefined,
            () => undefined,
          ),
        );
        untrackChildProcess(child.pid);
        trackedPid.current = undefined;
        yield* Effect.tryPromise({
          catch: cause => mapSpawnError('kill', cause),
          try: () => child.kill(),
        }).pipe(Effect.tapError(error => Effect.logError('Child kill failed', error.message)));
      }),
      pid: child.pid,
      writeStdin: chunk =>
        Effect.tryPromise({
          catch: cause => mapSpawnError('stdin', cause),
          try: () => child.write(Array.from(chunk)),
        }).pipe(Effect.tapError(error => Effect.logWarning('Child stdin write failed', error.message))),
    });
  },
  Effect.withSpan('TauriChildProcessSpawner.spawn'),
  Effect.annotateLogs({ module: 'ChildProcessSpawnerLive' }),
);

type BundledNodeLookup = Effect.Effect<BundledNodePaths | undefined, PlatformError.PlatformError>;

/**
 * Asked until it succeeds, then remembered (see {@link rememberSuccess}). `null` means "no Bundled Node" (dev build): keep the PATH behaviour. A failure (packaged build with a
 * missing sidecar, or the command unavailable) is NOT "no Bundled Node": it fails the spawn so the Node gate shows the
 * reinstall dialog instead of silently using a system Node (ADR 0028).
 */
const lookupBundledNode: BundledNodeLookup = Effect.tryPromise({
  catch: cause => mapSpawnError('spawn', cause),
  try: () => invoke<BundledNodePaths | null>('bundled_node_paths'),
}).pipe(
  Effect.tapError(error => Effect.logError('Bundled Node lookup failed', error.message)),
  Effect.map(paths => paths ?? undefined),
);

/** Like `Effect.cached`, but a failure is not remembered, so the gate's Retry can recover without an app restart. */
const rememberSuccess = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<Effect.Effect<A, E>> =>
  Effect.sync(() => {
    let remembered: { readonly value: A } | undefined;
    return Effect.suspend(() =>
      remembered === undefined
        ? effect.pipe(
            Effect.tap(value =>
              Effect.sync(() => {
                remembered = { value };
              }),
            ),
          )
        : Effect.succeed(remembered.value),
    );
  });

const makeSpawn =
  (
    hostEnv: Readonly<Record<string, string>>,
    bundledNode: BundledNodeLookup,
  ): ChildProcessSpawner.ChildProcessSpawner['Service']['spawn'] =>
  command => {
    if (command._tag === 'PipedCommand') {
      return Effect.logWarning('Piped commands are not supported by Tauri ChildProcessSpawner').pipe(
        Effect.andThen(
          Effect.fail(
            PlatformError.badArgument({
              description: 'Piped commands are not supported by the Tauri ChildProcessSpawner Live',
              method: 'spawn',
              module: 'ChildProcess',
            }),
          ),
        ),
      );
    }
    return command.command === ANTIGRAVITY_SPAWN_NAME
      ? spawnAntigravityProvider(command)
      : spawnStandard(command, hostEnv, bundledNode);
  };

/** Tauri `ChildProcessSpawner` Layer (requires {@link OS} for extendEnv). */
export const ChildProcessSpawnerLive: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner, never, OS> = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.gen(function* () {
    yield* Effect.logDebug('Installing Tauri ChildProcessSpawner');
    const os = yield* OS;
    const bundledNode = yield* rememberSuccess(lookupBundledNode);
    return ChildProcessSpawner.make(makeSpawn(os.env(), bundledNode));
  }),
);
