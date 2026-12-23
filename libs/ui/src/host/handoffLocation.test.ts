import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';

import { handoffTargetDirectories, resolveHandoffSource } from './handoffLocation.ts';

const a = resolve('/lib/a');
const b = resolve('/lib/b');
const file = resolve('/w/app.code-workspace');

describe('resolveHandoffSource', () => {
  it('uses the History cwd first, and always returns a list', () => {
    const source = resolveHandoffSource({ cwd: resolve('/live') }, { cwd: resolve('/w') });
    assert.deepStrictEqual(source, { additionalDirectories: [], cwd: resolve('/w') });
  });

  it('falls back to the live cwd and directories with no History row', () => {
    const source = resolveHandoffSource({ additionalDirectories: [a], cwd: resolve('/live') }, undefined);
    assert.deepStrictEqual(source, { additionalDirectories: [a], cwd: resolve('/live') });
  });

  it('hands off from the cwd an active session is actually using after a move', () => {
    const source = resolveHandoffSource({ cwd: resolve('/live'), status: 'active' }, { cwd: resolve('/original') });
    assert.strictEqual(source.cwd, resolve('/live'));
  });

  it('uses the History row alone with no live snapshot', () => {
    const source = resolveHandoffSource(undefined, {
      additionalDirectories: [b],
      cwd: resolve('/w'),
      workspaceFile: file,
    });
    assert.deepStrictEqual(source, { additionalDirectories: [b], cwd: resolve('/w'), workspaceFile: file });
  });

  it('lets an edited record win as a whole: its list, an emptied one and its missing Workspace file', () => {
    const live = { additionalDirectories: [a], cwd: resolve('/w'), workspaceFile: file };
    assert.deepStrictEqual(
      resolveHandoffSource(live, { additionalDirectories: [b], cwd: resolve('/w'), directoriesEdited: true }),
      { additionalDirectories: [b], cwd: resolve('/w'), directoriesEdited: true },
    );
    assert.deepStrictEqual(resolveHandoffSource(live, { cwd: resolve('/w'), directoriesEdited: true }), {
      additionalDirectories: [],
      cwd: resolve('/w'),
      directoriesEdited: true,
    });
  });
});

describe('handoffTargetDirectories', () => {
  const source = { additionalDirectories: [a], cwd: resolve('/w') };

  it('keeps the source list unedited when there is no target-only list', () => {
    assert.deepStrictEqual(handoffTargetDirectories(source, undefined), {
      additionalDirectories: [a],
      directoriesEdited: false,
    });
  });

  it('treats a same-set list as unedited and a different or empty one as edited', () => {
    assert.isFalse(handoffTargetDirectories(source, [a, a]).directoriesEdited);
    assert.isTrue(handoffTargetDirectories(source, [b]).directoriesEdited);
    assert.deepStrictEqual(handoffTargetDirectories(source, []), {
      additionalDirectories: [],
      directoriesEdited: true,
    });
  });

  it('always inherits the source edited marker', () => {
    assert.isTrue(handoffTargetDirectories({ ...source, directoriesEdited: true }, [a]).directoriesEdited);
  });
});
