import { assert, describe, it } from '@effect/vitest';

import type { UnifiedHistoryEntry } from './acpSessionBootstrap.ts';
import { groupAndSortSessionsForNav } from './groupAndSortSessionsForNav.ts';
import { directoryProject, workspaceProject } from './project.testing.ts';

/** A History row; `project` is the Project it belongs to (membership is the stored `projectId`). */
const row = (
  cwd: string,
  sessionId: string,
  updatedAt: string,
  project?: { readonly id: string },
): UnifiedHistoryEntry => ({
  cwd,
  launchTarget: 'codex-acp',
  ...(project === undefined ? {} : { projectId: project.id }),
  sessionId,
  updatedAt,
});

describe('groupAndSortSessionsForNav', () => {
  const p = directoryProject('/p');

  it('groups rows by Project, newest first, across launch targets', () => {
    const groups = groupAndSortSessionsForNav(
      [
        row('/p', 'old', '2024-01-01T00:00:00.000Z', p),
        { ...row('/p', 'new', '2024-06-01T00:00:00.000Z', p), launchTarget: 'claude-agent-acp' },
      ],
      [p],
    );
    assert.deepStrictEqual(
      groups.map(group => group.sessions.map(entry => entry.sessionId)),
      [['new', 'old']],
    );
  });

  it('orders by Last prompt time, falling back to updatedAt', () => {
    const withPrompt = (entry: UnifiedHistoryEntry, lastPromptTime: string): UnifiedHistoryEntry => ({
      ...entry,
      lastPromptTime,
    });
    const groups = groupAndSortSessionsForNav(
      [
        withPrompt(row('/p', 'touched-later', '2024-09-01T00:00:00.000Z', p), '2024-01-01T00:00:00.000Z'),
        withPrompt(row('/p', 'prompted-later', '2024-02-01T00:00:00.000Z', p), '2024-05-01T00:00:00.000Z'),
        row('/p', 'no-prompt', '2024-03-01T00:00:00.000Z', p),
      ],
      [p],
    );
    assert.deepStrictEqual(
      groups[0].sessions.map(entry => entry.sessionId),
      ['prompted-later', 'no-prompt', 'touched-later'],
    );
  });

  it('falls back to updatedAt when the Last prompt time is unparseable', () => {
    const groups = groupAndSortSessionsForNav(
      [
        row('/p', 'older', '2024-01-01T00:00:00.000Z', p),
        { ...row('/p', 'garbled', '2024-06-01T00:00:00.000Z', p), lastPromptTime: 'garbage' },
      ],
      [p],
    );
    assert.deepStrictEqual(
      groups[0].sessions.map(entry => entry.sessionId),
      ['garbled', 'older'],
    );
  });

  it('keeps a Project with no rows as an empty group', () => {
    assert.deepStrictEqual(groupAndSortSessionsForNav([], [p]), [{ project: p, sessions: [] }]);
  });

  it('drops rows that belong to no listed Project, whatever their cwd', () => {
    const groups = groupAndSortSessionsForNav(
      [
        row('/p', 'orphan', '2024-01-01T00:00:00.000Z'),
        row('/p', 'elsewhere', '2024-01-01T00:00:00.000Z', { id: 'gone' }),
      ],
      [p],
    );
    assert.deepStrictEqual(groups, [{ project: p, sessions: [] }]);
  });

  it('puts two Projects at one cwd in their own groups: membership is the Project, not the path', () => {
    const plain = directoryProject('/a');
    const withDirs = directoryProject('/a', { additionalDirectories: ['/lib'] });
    const groups = groupAndSortSessionsForNav(
      [
        row('/a', 'in-plain', '2024-01-01T00:00:00.000Z', plain),
        row('/a', 'in-dirs', '2024-01-02T00:00:00.000Z', withDirs),
      ],
      [plain, withDirs],
    );
    const sessionsOf = (id: string) =>
      groups.find(group => group.project.id === id)?.sessions.map(entry => entry.sessionId);
    assert.lengthOf(groups, 2);
    assert.deepStrictEqual(sessionsOf(plain.id), ['in-plain']);
    assert.deepStrictEqual(sessionsOf(withDirs.id), ['in-dirs']);
  });

  it('sorts groups by name case-insensitively and numerically, tie-break id', () => {
    const projects = ['/x/app10', '/z/apple', '/b/Apple', '/x/app2', '/a/zebra'].map(cwd => directoryProject(cwd));
    const groups = groupAndSortSessionsForNav([], projects);
    assert.deepStrictEqual(
      groups.map(group => group.project.cwd),
      ['/x/app2', '/x/app10', '/z/apple', '/b/Apple', '/a/zebra'],
    );
  });

  it('lists pinned Projects first, in pin order, then the rest by name', () => {
    const [alpha, beta, gamma, delta] = ['alpha', 'beta', 'gamma', 'delta'].map(name => directoryProject(`/p/${name}`));
    const groups = groupAndSortSessionsForNav(
      [],
      [alpha, { ...gamma, pinnedAt: 200 }, beta, { ...delta, pinnedAt: 100 }],
    );
    assert.deepStrictEqual(
      groups.map(group => group.project.name),
      ['delta', 'gamma', 'alpha', 'beta'],
    );
  });

  it('keeps a Workspace project with no rows and sorts it by its name', () => {
    const groups = groupAndSortSessionsForNav(
      [],
      [directoryProject('/z/beta'), workspaceProject('/y/alpha.code-workspace')],
    );
    assert.deepStrictEqual(
      groups.map(group => group.project.name),
      ['alpha', 'beta'],
    );
  });

  describe('worktree folds', () => {
    const primary = directoryProject('/repo/main', { pinnedAt: null });
    const linked = directoryProject('/repo/wt', { pinnedAt: 5 });
    const folds = new Map([[linked.id, primary.id]]);

    it("shows the linked-worktree Project's sessions in the primary Project group and drops the duplicate group", () => {
      const groups = groupAndSortSessionsForNav(
        [
          row('/repo/main', 'm1', '2024-01-01T00:00:00.000Z', primary),
          row('/repo/wt', 'w1', '2024-02-01T00:00:00.000Z', linked),
        ],
        [primary, linked],
        folds,
      );
      assert.deepStrictEqual(
        groups.map(group => [group.project.id, group.sessions.map(entry => [entry.sessionId, entry.cwd])]),
        [
          [
            primary.id,
            [
              ['w1', '/repo/wt'],
              ['m1', '/repo/main'],
            ],
          ],
        ],
      );
    });

    it('ignores a fold whose target is not listed (archived/hidden primary): both groups stay', () => {
      const groups = groupAndSortSessionsForNav(
        [row('/repo/wt', 'w1', '2024-02-01T00:00:00.000Z', linked)],
        [linked],
        folds,
      );
      assert.deepStrictEqual(
        groups.map(group => group.project.id),
        [linked.id],
      );
    });

    it('no folds leaves every Project its own group', () => {
      assert.lengthOf(groupAndSortSessionsForNav([], [primary, linked]), 2);
    });
  });
});
