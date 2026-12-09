import { join, resolve } from 'node:path';

import { assert, describe, it } from 'vitest';

import { bundledNodeSpawnFor, isBundledNodeCommand } from './bundledNode.ts';

const root = resolve('app');
const paths = { node: join(root, 'node'), npmCli: join(root, 'npm', 'bin', 'npm-cli.js') };

describe('bundledNodeSpawnFor', () => {
  it('passes everything through when there is no Bundled Node (dev)', () => {
    assert.strictEqual(bundledNodeSpawnFor(undefined, 'node'), 'passthrough');
    assert.strictEqual(bundledNodeSpawnFor(undefined, 'npm'), 'passthrough');
  });

  it('passes other commands through even with a Bundled Node', () => {
    assert.strictEqual(bundledNodeSpawnFor(paths, 'claude'), 'passthrough');
    assert.strictEqual(bundledNodeSpawnFor(paths, 'fd'), 'passthrough');
  });

  it('runs node and npm on the Bundled Node', () => {
    assert.strictEqual(bundledNodeSpawnFor(paths, 'node'), 'bundled');
    assert.strictEqual(bundledNodeSpawnFor(paths, 'npm'), 'bundled');
  });

  it('only node and npm depend on the Bundled Node lookup', () => {
    assert.isTrue(isBundledNodeCommand('node'));
    assert.isTrue(isBundledNodeCommand('npm'));
    assert.isFalse(isBundledNodeCommand('fd'));
  });
});
