import { assert, describe, it } from '@effect/vitest';

import { directoryProject } from './project.testing.ts';
import { effectiveFolds, foldTarget, groupProjectIds } from './projectFolds.ts';

describe('projectFolds', () => {
  const main = { ...directoryProject('/repo'), id: 'main' };
  const wt = { ...directoryProject('/repo-wt'), id: 'wt' };
  const raw = new Map([['wt', 'main']]);

  it('holds while both are active, or both archived', () => {
    assert.deepStrictEqual([...effectiveFolds([main, wt], raw)], [['wt', 'main']]);
    assert.deepStrictEqual(
      [
        ...effectiveFolds(
          [
            { ...main, archivedAt: 1 },
            { ...wt, archivedAt: 2 },
          ],
          raw,
        ),
      ],
      [['wt', 'main']],
    );
  });

  it('dissolves when one side is archived alone or missing', () => {
    assert.strictEqual(effectiveFolds([main, { ...wt, archivedAt: 1 }], raw).size, 0);
    assert.strictEqual(effectiveFolds([{ ...main, archivedAt: 1 }, wt], raw).size, 0);
    assert.strictEqual(effectiveFolds([wt], raw).size, 0);
  });

  it('names the group of a primary and the primary of a member', () => {
    assert.deepStrictEqual(groupProjectIds(raw, 'main'), ['main', 'wt']);
    assert.deepStrictEqual(groupProjectIds(raw, 'wt'), ['wt']);
    assert.strictEqual(foldTarget(raw, 'wt'), 'main');
    assert.strictEqual(foldTarget(raw, 'main'), 'main');
  });
});
