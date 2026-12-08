import { assert, describe, it } from '@effect/vitest';

import { defaultProjectName } from './projectPaths.ts';

describe('defaultProjectName', () => {
  it('is the file name without the extension for a Workspace file, else the last segment', () => {
    assert.strictEqual(defaultProjectName('/ws/one.code-workspace'), 'one');
    assert.strictEqual(defaultProjectName('/x/My App.Code-Workspace'), 'My App');
    assert.strictEqual(defaultProjectName('/a/app/'), 'app');
    assert.strictEqual(defaultProjectName('C:\\work\\app'), 'app');
    assert.strictEqual(defaultProjectName('/'), '/');
  });

  it('keeps the extension of a directory named like a Workspace file when told it is a directory', () => {
    assert.strictEqual(defaultProjectName('/x/dir.code-workspace', 'directory'), 'dir.code-workspace');
  });
});
