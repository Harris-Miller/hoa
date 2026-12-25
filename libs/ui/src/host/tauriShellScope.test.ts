/**
 * The desktop Tauri shell scopes (`capabilities/default.json`) and the Rust host (`lib.rs`) repeat strings that live in
 * TypeScript. A mismatch compiles but fails at runtime (Tauri refuses the spawn), so pin them to the TS constants here.
 */
import { readFileSync } from 'node:fs';

import { assert, describe, it } from '@effect/vitest';
import { HOA_DEV_HOME_DIRNAME, HOA_HOME_DIRNAME } from '@lib/hoa-home';

import capabilities from '../../../../apps/desktop/src-tauri/capabilities/default.json' with { type: 'json' };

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
  it('keeps Host commands and drops Provider and Keep-awake process scopes', () => {
    const commands = spawnScope().map(entry => entry.cmd);
    assert.includeMembers(commands, ['node', 'git', 'fd']);
    assert.notIncludeMembers(commands, [
      'claude',
      'codex',
      'agy',
      'cursor-agent',
      'npm',
      '/usr/bin/caffeinate',
      '/usr/bin/systemd-inhibit',
    ]);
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
});

describe('Rust host', () => {
  it('names the HOA home directory like TypeScript', () => {
    const libRs = readFileSync(new URL('../../../../apps/desktop/src-tauri/src/lib.rs', import.meta.url), 'utf8');
    assert.include(libRs, `const HOA_HOME_DIRNAME: &str = "${HOA_HOME_DIRNAME}";`);
    assert.include(libRs, `const HOA_DEV_HOME_DIRNAME: &str = "${HOA_DEV_HOME_DIRNAME}";`);
  });
});
