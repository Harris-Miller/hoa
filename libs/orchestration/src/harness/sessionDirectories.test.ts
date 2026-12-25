import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';

import { normalizeSessionInfo } from './acpSessionBootstrap.ts';
import {
  directoriesButtonLabel,
  resolveSessionDirectories,
  sameDirectories,
  sessionDirectoriesBadge,
} from './sessionDirectories.ts';

describe('resolveSessionDirectories', () => {
  it('prefers the snapshot Session, else the History entry', () => {
    assert.deepStrictEqual(
      resolveSessionDirectories(
        { additionalDirectories: [resolve('/snap')], workspaceFile: resolve('/snap.code-workspace') },
        { additionalDirectories: [resolve('/history')], workspaceFile: resolve('/history.code-workspace') },
      ),
      { additionalDirectories: [resolve('/snap')], workspaceFile: resolve('/snap.code-workspace') },
    );
    assert.deepStrictEqual(
      resolveSessionDirectories(
        {},
        { additionalDirectories: [resolve('/history')], workspaceFile: resolve('/history.code-workspace') },
      ),
      { additionalDirectories: [resolve('/history')], workspaceFile: resolve('/history.code-workspace') },
    );
    assert.deepStrictEqual(resolveSessionDirectories(undefined, undefined), {});
  });

  it('treats an empty list as absent, so the History entry fills in', () => {
    assert.deepStrictEqual(
      resolveSessionDirectories({ additionalDirectories: [] }, { additionalDirectories: [resolve('/h')] }),
      {
        additionalDirectories: [resolve('/h')],
      },
    );
    assert.deepStrictEqual(resolveSessionDirectories({ additionalDirectories: [] }, undefined), {});
  });
});

describe('resolveSessionDirectories with an edited list', () => {
  it('lets the edited History list win over the snapshot, even when it is empty', () => {
    assert.deepStrictEqual(
      resolveSessionDirectories(
        { additionalDirectories: [resolve('/snap')], workspaceFile: resolve('/snap.code-workspace') },
        {
          additionalDirectories: [resolve('/mine')],
          directoriesEdited: true,
          workspaceFile: resolve('/w.code-workspace'),
        },
      ),
      {
        additionalDirectories: [resolve('/mine')],
        directoriesEdited: true,
        workspaceFile: resolve('/w.code-workspace'),
      },
    );
    assert.deepStrictEqual(
      resolveSessionDirectories(
        { additionalDirectories: [resolve('/snap')] },
        { directoriesEdited: true, workspaceFile: resolve('/w.code-workspace') },
      ),
      { directoriesEdited: true, workspaceFile: resolve('/w.code-workspace') },
    );
  });

  it('an unedited History entry keeps today’s precedence', () => {
    assert.deepStrictEqual(
      resolveSessionDirectories(
        { additionalDirectories: [resolve('/snap')] },
        { additionalDirectories: [resolve('/h')] },
      ),
      { additionalDirectories: [resolve('/snap')] },
    );
  });
});

describe('sessionDirectoriesBadge', () => {
  it('is absent for a plain session and names the file and the count otherwise', () => {
    assert.isUndefined(sessionDirectoriesBadge({}));
    assert.isUndefined(sessionDirectoriesBadge({ additionalDirectories: [] }));
    assert.strictEqual(sessionDirectoriesBadge({ additionalDirectories: [resolve('/a')] }), '1 additional directory');
    assert.strictEqual(
      sessionDirectoriesBadge({ additionalDirectories: [resolve('/a'), resolve('/b')] }),
      '2 additional directories',
    );
    assert.strictEqual(
      sessionDirectoriesBadge({ workspaceFile: resolve('/w/app.code-workspace') }),
      'Workspace file: app',
    );
    assert.strictEqual(
      sessionDirectoriesBadge({
        additionalDirectories: [resolve('/a'), resolve('/b')],
        workspaceFile: resolve('/w/app.code-workspace'),
      }),
      'Workspace file: app · 2 additional directories',
    );
  });
});

describe('sameDirectories', () => {
  it('compares as a set: order and duplicates do not matter, empty equals absent', () => {
    assert.isTrue(sameDirectories([resolve('/a'), resolve('/b')], [resolve('/b'), resolve('/a')]));
    assert.isTrue(sameDirectories([resolve('/a'), resolve('/a')], [resolve('/a')]));
    assert.isTrue(sameDirectories([], undefined));
    assert.isTrue(sameDirectories(undefined, undefined));
    assert.isFalse(sameDirectories([resolve('/a')], [resolve('/a'), resolve('/b')]));
    assert.isFalse(sameDirectories([resolve('/a')], undefined));
  });
});

describe('normalizeSessionInfo directories', () => {
  it('never lifts Additional directories or a workspace file off a session/list row', () => {
    const row = normalizeSessionInfo({
      additionalDirectories: [resolve('/a')],
      cwd: resolve('/w'),
      sessionId: 's1',
      workspaceFile: resolve('/w/app.code-workspace'),
    });
    assert.isDefined(row);
    assert.isFalse('additionalDirectories' in row);
    assert.isFalse('workspaceFile' in row);
  });

  it('never lifts the edited marker off a session/list row', () => {
    const row = normalizeSessionInfo({ cwd: resolve('/w'), directoriesEdited: true, sessionId: 's1' });
    assert.isOk(row);
    assert.notProperty(row, 'directoriesEdited');
  });
});

describe('directoriesButtonLabel', () => {
  it('invites when empty, else shows the count', () => {
    assert.strictEqual(directoriesButtonLabel(0), '+ directories');
    assert.strictEqual(directoriesButtonLabel(2), '+2 directories');
  });
});
