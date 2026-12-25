import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Which port and client kind a Host's hub client uses, and when it must run degraded from the start. */
import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { BundledResource, OS } from '@lib/context-services';
import { DEFAULT_DEV_HUB_PORT, DEFAULT_HUB_PORT } from '@lib/orchestration/protocol';
import { Effect, Layer, Sink, Stream } from 'effect';
import { ChildProcessSpawner } from 'effect/process';
import { AtomRegistry } from 'effect/reactivity';

import { hostHubClientOptions, launchHub } from './hubLauncher.ts';

/** A temp OS home whose `~/.hoa` and `~/.hoa-dev` hold the given `settings.json` (none when undefined). */
const hostLayer = (settings: string | undefined, env: Record<string, string> = {}, devSettings?: string) => {
  const home = mkdtempSync(join(tmpdir(), 'hoa-hub-options-'));
  for (const [dir, content] of [
    ['.hoa', settings],
    ['.hoa-dev', devSettings],
  ] as const) {
    if (content !== undefined) {
      mkdirSync(join(home, dir));
      writeFileSync(join(home, dir, 'settings.json'), content);
    }
  }
  return Layer.mergeAll(
    NodeFileSystem.layer,
    NodePath.layer,
    Layer.succeed(OS, { arch: () => 'arm64', cwd: () => home, env: () => env, homedir: () => home, platform }),
  );
};

const registry = AtomRegistry.make();

describe('hostHubClientOptions', () => {
  it.effect('uses the default port when the user has not set one', () =>
    Effect.gen(function* () {
      const options = yield* hostHubClientOptions(registry);
      assert.strictEqual(options.port, DEFAULT_HUB_PORT);
      assert.strictEqual(options.clientKind, 'desktop');
    }).pipe(Effect.provide(hostLayer(undefined))),
  );

  it.effect('uses the hubPort User setting, so every client on the machine agrees on another port', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* hostHubClientOptions(registry)).port, 50123);
    }).pipe(Effect.provide(hostLayer('{ "hubPort": 50123, "theme": "dark" }'))),
  );

  it.effect('ignores a hubPort that is not a port', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* hostHubClientOptions(registry)).port, DEFAULT_HUB_PORT);
    }).pipe(Effect.provide(hostLayer('{ "hubPort": "near the window" }'))),
  );

  it.effect('each profile reads its own port from its own home', () =>
    Effect.gen(function* () {
      const dev = yield* hostHubClientOptions(registry, 'dev');
      const prod = yield* hostHubClientOptions(registry, 'prod');
      assert.strictEqual(dev.port, 50124);
      assert.strictEqual(dev.buildTarget, 'dev');
      assert.strictEqual(prod.port, 50123);
    }).pipe(Effect.provide(hostLayer('{ "hubPort": 50123, "devHubPort": 1 }', {}, '{ "devHubPort": 50124 }'))),
  );

  it.effect('development defaults to its own port, ignoring production settings', () =>
    Effect.gen(function* () {
      // A dev database already exists, so nothing is seeded and production's `devHubPort` is never read.
      assert.strictEqual((yield* hostHubClientOptions(registry, 'dev')).port, DEFAULT_DEV_HUB_PORT);
    }).pipe(Effect.provide(hostLayer('{ "devHubPort": 50124 }', {}, '{}'))),
  );

  it.effect('a remote VS Code window runs degraded', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(hostHubClientOptions(registry));
      assert.include(error.reason, 'ssh-remote');
    }).pipe(Effect.provide(hostLayer(undefined, { HOA_HOST: 'vscode', HOA_VSCODE_REMOTE_NAME: 'ssh-remote' }))),
  );
});

describe('launchHub', () => {
  it.effect("turns off Node's subprocess debug log, which would write environments to hub.log", () => {
    const spawned: { readonly env: unknown; readonly extendEnv: unknown }[] = [];
    const spawner = ChildProcessSpawner.make(command =>
      Effect.sync(() => {
        if (command._tag === 'StandardCommand' && command.args.includes('--port')) {
          spawned.push({ env: command.options.env, extendEnv: command.options.extendEnv });
        }
        return ChildProcessSpawner.makeHandle({
          all: Stream.empty,
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({ _tag: 'Exited' as const, code: ChildProcessSpawner.ExitCode(0) }),
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          pid: ChildProcessSpawner.ProcessId(1),
          stderr: Stream.empty,
          stdin: Sink.drain,
          stdout: Stream.empty,
          unref: Effect.succeed(Effect.void),
        });
      }),
    );
    return Effect.gen(function* () {
      yield* launchHub(50123, 'prod');
      assert.deepStrictEqual(spawned, [
        { env: { NODE_DEBUG: '', HOA_CURSOR_BETA: 'true', HOA_MOCK_ACP: 'true' }, extendEnv: true },
      ]);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          hostLayer(undefined, { PATH: dirname(process.execPath) }),
          Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Layer.succeed(BundledResource, { resolve: (path: string) => Effect.succeed(path) }),
        ),
      ),
    );
  });
});
