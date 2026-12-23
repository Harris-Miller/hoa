import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { assert, describe, it } from 'vitest';

import { devManifest } from '../../scripts/devManifest.mjs';
import { resolveExtensionManifest } from '../extensionManifest.ts';

const base = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')) as Parameters<
  typeof resolveExtensionManifest
>[0] & { readonly publisher: string; readonly version: string };

describe('the development extension', () => {
  const dev = devManifest(base, '1.2.3-local.4');

  it('has its own identity, view and command, and no prepublish script', () => {
    assert.strictEqual(`${dev.publisher}.${dev.name}`, 'harris-miller.hoa-vscode-dev');
    assert.strictEqual(dev.version, '1.2.3-local.4');
    assert.notProperty(dev.scripts, 'vscode:prepublish');
    assert.deepStrictEqual(resolveExtensionManifest(dev), {
      focusCommand: 'hoa-dev.focus',
      isDevProfile: true,
      viewId: 'hoa-dev.sidebar',
    });
  });

  it('leaves the production manifest on its own ids and home', () => {
    assert.deepStrictEqual(resolveExtensionManifest(base), {
      focusCommand: 'hoa.focus',
      isDevProfile: false,
      viewId: 'hoa.sidebar',
    });
  });
});
