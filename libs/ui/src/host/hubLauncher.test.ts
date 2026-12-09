import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';

/** Which port and client kind a Host's hub client uses, and when it must run degraded from the start. */
import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { OS } from '@lib/context-services';
import { DEFAULT_DEV_HUB_PORT, DEFAULT_HUB_PORT } from '@lib/hub/protocol';
import { Effect, Layer } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import { hostHubClientOptions } from './hubLauncher.ts';

/** A temp OS home whose `~/.hoa/settings.json` holds `settings` (none when undefined). */
const hostLayer = (settings: string | undefined, env: Record<string, string> = {}) => {
  const home = mkdtempSync(join(tmpdir(), 'hoa-hub-options-'));
  if (settings !== undefined) {
    mkdirSync(join(home, '.hoa'));
    writeFileSync(join(home, '.hoa', 'settings.json'), settings);
  }
  return Layer.mergeAll(
    NodeFileSystem.layer,
    NodePath.layer,
    Layer.succeed(OS, { arch: () => 'arm64', cwd: () => home, env: () => env, homedir: () => home, platform }),
  );
};

const registry = AtomRegistry.make();

describe('hostHubClientOptions', () => {
  it.effect('isolates live development branches from packaged development', () =>
    Effect.gen(function* () {
      const branch = yield* hostHubClientOptions(registry, 'dev', 'feature/login');
      const other = yield* hostHubClientOptions(registry, 'dev', 'feature/logout');
      const packaged = yield* hostHubClientOptions(registry, 'dev');
      assert.notStrictEqual(branch.port, other.port);
      assert.notStrictEqual(branch.databaseFile, other.databaseFile);
      assert.match(branch.databaseFile, /^hoa-feature-login-[a-f0-9]{8}\.sqlite$/u);
      assert.strictEqual(packaged.databaseFile, 'hoa.sqlite');
    }).pipe(Effect.provide(hostLayer(undefined))),
  );

  it.effect('accepts a branch port override and rejects ports used by packaged hubs', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* hostHubClientOptions(registry, 'dev', 'feature/login')).port, 50124);
      const conflict = yield* Effect.flip(hostHubClientOptions(registry, 'dev', 'feature/other'));
      assert.include(conflict.reason, 'devBranchHubPorts');
    }).pipe(
      Effect.provide(
        hostLayer('{ "hubPort": 50123, "devBranchHubPorts": { "feature/login": 50124, "feature/other": 50123 } }'),
      ),
    ),
  );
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

  it.effect('keeps development defaults and overrides separate from production', () =>
    Effect.gen(function* () {
      const dev = yield* hostHubClientOptions(registry, 'dev');
      const prod = yield* hostHubClientOptions(registry, 'prod');
      assert.strictEqual(dev.port, DEFAULT_DEV_HUB_PORT);
      assert.strictEqual(dev.buildTarget, 'dev');
      assert.strictEqual(prod.port, 50123);
    }).pipe(Effect.provide(hostLayer('{ "hubPort": 50123 }'))),
  );

  it.effect('uses the development override and rejects a collision', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(hostHubClientOptions(registry, 'dev'));
      assert.include(error.reason, 'devHubPort');
      assert.strictEqual((yield* hostHubClientOptions(registry, 'prod')).port, 50123);
    }).pipe(Effect.provide(hostLayer('{ "hubPort": 50123, "devHubPort": 50123 }'))),
  );

  it.effect('uses a distinct development override', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* hostHubClientOptions(registry, 'dev')).port, 50124);
    }).pipe(Effect.provide(hostLayer('{ "devHubPort": 50124 }'))),
  );

  it.effect('a remote VS Code window runs degraded', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(hostHubClientOptions(registry));
      assert.include(error.reason, 'ssh-remote');
    }).pipe(Effect.provide(hostLayer(undefined, { HOA_HOST: 'vscode', HOA_VSCODE_REMOTE_NAME: 'ssh-remote' }))),
  );
});
