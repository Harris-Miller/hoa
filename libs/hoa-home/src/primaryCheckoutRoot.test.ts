import { assert, describe, it } from '@effect/vitest';

import { primaryCheckoutRootOf } from './projectPaths.ts';

describe('primaryCheckoutRootOf', () => {
  it('is the parent of a `.git` common dir, in the separators of the asked path', () => {
    assert.strictEqual(primaryCheckoutRootOf('/work/app/.git\n', '/work/app/pkg'), '/work/app');
    assert.strictEqual(
      primaryCheckoutRootOf('C:/work/app/.git/', String.raw`C:\work\app\pkg`),
      String.raw`C:\work\app`,
    );
    assert.strictEqual(primaryCheckoutRootOf(String.raw`C:\work\app\.git`, 'C:/work/app'), 'C:/work/app');
    assert.strictEqual(primaryCheckoutRootOf('/.git', '/x'), '/');
    assert.strictEqual(primaryCheckoutRootOf('C:/.git', String.raw`C:\x`), 'C:\\');
  });

  it('is undefined for a bare repo, a submodule and no answer', () => {
    assert.isUndefined(primaryCheckoutRootOf('/work/app.git', '/work/app.git'));
    assert.isUndefined(primaryCheckoutRootOf('/work/app/.git/modules/sub', '/work/app/sub'));
    assert.isUndefined(primaryCheckoutRootOf('', '/x'));
  });
});
