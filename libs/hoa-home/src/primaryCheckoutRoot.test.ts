import { assert, describe, it } from '@effect/vitest';

import { parseGitCheckout, primaryCheckoutRootIn, primaryCheckoutRootOf } from './projectPaths.ts';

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

describe('parseGitCheckout', () => {
  it('reads the three lines and normalizes Windows separators and an empty prefix', () => {
    assert.deepStrictEqual(parseGitCheckout('C:/Repo/.git\nC:/Repo\n\n'), {
      commonDir: 'C:/Repo/.git',
      prefix: [],
      topLevel: 'C:/Repo',
    });
    assert.deepStrictEqual(parseGitCheckout('/r/.git\r\n/r/wt\r\na/b/\r\n')?.prefix, ['a', 'b']);
  });

  it('is undefined without a top level (bare repo or inside .git)', () => {
    assert.isUndefined(parseGitCheckout('/r/.git\n\n\n'));
    assert.isUndefined(parseGitCheckout(''));
  });
});

describe('primaryCheckoutRootIn', () => {
  const at = (stdout: string, like: string) => {
    const checkout = parseGitCheckout(stdout);
    return checkout === undefined ? undefined : primaryCheckoutRootIn(checkout, like);
  };

  it('keeps a symlinked primary checkout in the spelling it was asked about', () => {
    assert.strictEqual(at('/real/app/.git\n/real/app\n\n', '/link/app'), '/link/app');
    assert.strictEqual(at('/real/app/.git\n/real/app\npkg/a/\n', '/link/app/pkg/a'), '/link/app');
    assert.strictEqual(
      at('C:/real/app/.git\nC:/real/app\npkg/\n', String.raw`D:\link\app\pkg`),
      String.raw`D:\link\app`,
    );
  });

  it("uses git's path for a linked worktree or when the segments do not match git's prefix", () => {
    assert.strictEqual(at('/real/app/.git\n/wt/feature\n\n', '/wt/feature'), '/real/app');
    assert.strictEqual(at('/real/app/.git\n/real/app\npkg/a/\n', '/link/app/pkg/other'), '/real/app');
  });

  it('is undefined for a submodule', () => {
    assert.isUndefined(at('/real/app/.git/modules/sub\n/real/app/sub\n\n', '/real/app/sub'));
  });
});
