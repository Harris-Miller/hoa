/**
 * The desktop Tauri shell scopes (`capabilities/default.json`, `npm-unix.json`, `npm-windows.json`) and the Rust host (`lib.rs`) repeat strings that live in
 * TypeScript. A mismatch compiles but fails at runtime (Tauri refuses the spawn), so pin them to the TS constants here.
 */
import { readFileSync } from 'node:fs';

import { assert, describe, it } from '@effect/vitest';
import {
  HOA_DEV_HOME_DIRNAME,
  HOA_HOME_DIRNAME,
  HOA_HOME_DIRNAMES,
  PROVIDER_RUNTIME_DIRNAME,
  PROVIDERS_DIRNAME,
} from '@lib/hoa-home';

import capabilities from '../../../../apps/desktop/src-tauri/capabilities/default.json' with { type: 'json' };
import npmUnix from '../../../../apps/desktop/src-tauri/capabilities/npm-unix.json' with { type: 'json' };
import npmWindows from '../../../../apps/desktop/src-tauri/capabilities/npm-windows.json' with { type: 'json' };
import { keepAwakeHoldCommand } from './keepAwake.ts';

describe('Tauri window permissions', () => {
  it('allows the prerequisite gate to close the desktop window', () => {
    assert.include(capabilities.permissions, 'core:window:allow-close');
  });
});

type ScopeArg = string | { readonly validator: string };
type ScopeEntry = { readonly args?: boolean | readonly ScopeArg[]; readonly cmd?: string; readonly name: string };

const spawnScope = (file: { readonly permissions: readonly unknown[] } = capabilities): readonly ScopeEntry[] => {
  const permissions: readonly unknown[] = file.permissions;
  const permission = permissions.find(
    (entry): entry is { allow: readonly ScopeEntry[]; identifier: string } =>
      typeof entry === 'object' && entry !== null && 'identifier' in entry && entry.identifier === 'shell:allow-spawn',
  );
  assert.isDefined(permission, 'shell:allow-spawn permission');
  return permission.allow;
};

describe('Tauri shell scope', () => {
  it.each(['darwin', 'linux'])('allows the exact %s Keep-awake hold command', platform => {
    const hold = keepAwakeHoldCommand(platform);
    assert.isDefined(hold);
    const entry = spawnScope().find(candidate => candidate.name === hold.command);
    assert.isDefined(entry, `no spawn scope entry named ${hold.command}`);
    assert.strictEqual(entry.cmd, hold.command);
    assert.deepStrictEqual(entry.args, hold.args);
  });

  it('spawns the Antigravity CLI only as `agy acp` or `agy --version`', () => {
    const entries = spawnScope().filter(candidate => candidate.cmd === 'agy');
    assert.deepStrictEqual(entries, [{ args: [{ validator: '^(acp|--version)$' }], cmd: 'agy', name: 'agy' }]);
  });

  it('checks the Windows agy install dir with a real Tauri base-directory token', () => {
    const permissions: readonly unknown[] = capabilities.permissions;
    const exists = permissions.find(
      (entry): entry is { allow: readonly { path: string }[]; identifier: string } =>
        typeof entry === 'object' && entry !== null && 'identifier' in entry && entry.identifier === 'fs:allow-exists',
    );
    assert.isDefined(exists);
    const paths: readonly string[] = exists.allow.map(entry => entry.path);
    assert.include(paths, '$LOCALDATA/agy/bin/**');
    assert.isFalse(paths.some(path => path.includes('$LOCALAPPDATA')));
  });

  it.each([
    ['unix', npmUnix, 'npm'],
    ['windows', npmWindows, 'npm.cmd'],
  ] as const)('names the %s npm scopes after the same operations, spawning %s', (_platform, file, cmd) => {
    const entries = spawnScope(file);
    assert.deepStrictEqual(entries.map(entry => entry.name).sort(), [
      'provider-npm-install',
      'provider-npm-version',
      'provider-npm-view',
    ]);
    for (const entry of entries) {
      assert.strictEqual(entry.cmd, cmd);
    }
  });

  it.each([
    ['unix', npmUnix, '/'],
    ['windows', npmWindows, '\\'],
    ['windows', npmWindows, '/'],
  ] as const)('validates %s provider runtime install prefixes under the HOA home (%s)', (_platform, file, sep) => {
    const install = spawnScope(file).find(candidate => candidate.name === 'provider-npm-install');
    assert.isDefined(install);
    assert.isTrue(Array.isArray(install.args));
    const prefixValidator = (install.args as readonly ScopeArg[]).find(
      (arg): arg is { validator: string } => typeof arg === 'object',
    );
    assert.isDefined(prefixValidator);
    const prefix = new RegExp(prefixValidator.validator);
    const runtimeDir = (home: string, id: string, dirname: string = HOA_HOME_DIRNAME) =>
      [home, dirname, PROVIDERS_DIRNAME, id, PROVIDER_RUNTIME_DIRNAME, '1.2.3'].join(sep);
    const home = sep === '\\' ? 'C:\\Users\\me' : '/Users/me';
    for (const dirname of HOA_HOME_DIRNAMES) {
      assert.isTrue(prefix.test(runtimeDir(home, 'claude-agent-acp', dirname)));
      assert.isTrue(prefix.test(runtimeDir(home, 'codex-acp', dirname)));
    }
    assert.isFalse(prefix.test(runtimeDir(home, 'other-acp')));
    assert.isFalse(prefix.test(['', 'Users', 'me', '.ao', 'providers', 'codex-acp', 'runtime', '1.2.3'].join(sep)));
  });
});

describe('Rust host', () => {
  it('names the HOA home directory like TypeScript', () => {
    const libRs = readFileSync(new URL('../../../../apps/desktop/src-tauri/src/lib.rs', import.meta.url), 'utf8');
    assert.include(libRs, `const HOA_HOME_DIRNAME: &str = "${HOA_HOME_DIRNAME}";`);
    assert.include(libRs, `const HOA_DEV_HOME_DIRNAME: &str = "${HOA_DEV_HOME_DIRNAME}";`);
  });
});
