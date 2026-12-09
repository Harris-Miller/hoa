import { assert, describe, it } from 'vitest';

import { bundledNodeSpawnFor } from './bundledNode.ts';

const paths = { node: '/app/node', npmCli: '/app/npm/bin/npm-cli.js' };
const PREFIX = '/Users/a/.hoa/providers/claude-agent-acp/runtime/1.2.3';

describe('bundledNodeSpawnFor', () => {
  it('passes everything through when there is no Bundled Node (dev)', () => {
    assert.deepStrictEqual(bundledNodeSpawnFor(undefined, 'node', ['x.js']), { _tag: 'passthrough' });
    assert.deepStrictEqual(bundledNodeSpawnFor(undefined, 'npm', ['--version']), { _tag: 'passthrough' });
  });

  it('passes other commands through even with a Bundled Node', () => {
    assert.deepStrictEqual(bundledNodeSpawnFor(paths, 'claude', ['--version']), { _tag: 'passthrough' });
  });

  it('runs node on the sidecar with the args as given', () => {
    assert.deepStrictEqual(bundledNodeSpawnFor(paths, 'node', ['a.mjs', '--x']), {
      _tag: 'sidecar',
      args: ['a.mjs', '--x'],
    });
  });

  it('runs the three provider npm operations through the bundled npm-cli', () => {
    assert.deepStrictEqual(bundledNodeSpawnFor(paths, 'npm', ['--version']), {
      _tag: 'sidecar',
      args: [paths.npmCli, '--version'],
    });
    const install = [
      'install',
      '--prefix',
      PREFIX,
      '--omit=optional',
      '--ignore-scripts',
      '@agentclientprotocol/claude-agent-acp@1.2.3',
    ];
    assert.deepStrictEqual(bundledNodeSpawnFor(paths, 'npm', install), {
      _tag: 'sidecar',
      args: [paths.npmCli, ...install],
    });
  });

  it('refuses any other npm invocation', () => {
    assert.deepStrictEqual(bundledNodeSpawnFor(paths, 'npm', ['exec', 'evil']), { _tag: 'refused' });
  });
});
