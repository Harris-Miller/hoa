import { resolve, sep } from 'node:path';

import { assert, describe, it } from 'vitest';

import { extensionHoaHome, isProviderCurrentJsonPath } from '../providerStatePath';

const HOME = resolve('/home/operator');
const fixturePath = (...segments: string[]) => [HOME, ...segments].join(sep);

const HOA_HOME = extensionHoaHome(HOME, undefined, false);

describe('isProviderCurrentJsonPath', () => {
  it('accepts a provider current.json under ~/.hoa/providers', () => {
    assert.isTrue(
      isProviderCurrentJsonPath(HOA_HOME, fixturePath('.hoa', 'providers', 'claude-agent-acp', 'current.json')),
    );
  });

  it('follows the dev profile and HOA_HOME', () => {
    const devFile = fixturePath('.hoa-dev', 'providers', 'codex-acp', 'current.json');
    assert.isTrue(isProviderCurrentJsonPath(extensionHoaHome(HOME, '', true), devFile));
    assert.isFalse(isProviderCurrentJsonPath(HOA_HOME, devFile));
    assert.isTrue(
      isProviderCurrentJsonPath(
        extensionHoaHome(HOME, resolve('/runs/a'), true),
        resolve('/runs/a/providers/codex-acp/current.json'),
      ),
    );
  });

  it('rejects other files, traversal and nested paths', () => {
    for (const path of [
      fixturePath('.hoa', 'settings.json'),
      fixturePath('.hoa', 'providers', 'claude-agent-acp', 'runtime', '1.0.0', 'current.json'),
      fixturePath('.hoa', 'providers', '..', 'settings.json'),
      fixturePath('.hoa', 'providers', 'claude-agent-acp', '..', 'x', 'current.json'),
      fixturePath('.hoa', 'providers', 'Bad_Id', 'current.json'),
      fixturePath('.hoa', 'providers', 'current.json'),
      resolve('/etc/.hoa/providers/claude-agent-acp/current.json'),
    ]) {
      assert.isFalse(isProviderCurrentJsonPath(HOA_HOME, path), path);
    }
  });
});
