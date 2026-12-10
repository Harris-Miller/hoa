import { assert, describe, it } from '@effect/vitest';

import { failureNewSessionStart } from './failureNewSessionStart.ts';
import type { Project } from './projectResolution.ts';

const project = (id: string, cwd: string): Project => ({
  additionalDirectories: [],
  archivedAt: null,
  createdAt: 0,
  cwd,
  id,
  kind: 'directory',
  name: id,
  ordinal: 0,
  pinnedAt: null,
  workspaceFile: null,
});

const projects = [project('main', '/repo'), project('wt', '/repo-wt'), project('other', '/other')];
const folds = new Map([['wt', 'main']]);

describe('failureNewSessionStart', () => {
  it('keeps a folded linked worktree session in its own cwd and names its Project', () => {
    assert.deepStrictEqual(failureNewSessionStart(projects, folds, { cwd: '/repo-wt/sub', projectId: 'wt' }), {
      cwd: '/repo-wt/sub',
      projectId: 'wt',
    });
  });

  it('infers the folded Project from the cwd when the session stores none', () => {
    assert.deepStrictEqual(failureNewSessionStart(projects, folds, { cwd: '/repo-wt' }), {
      cwd: '/repo-wt',
      projectId: 'wt',
    });
  });

  it('starts an unfolded Project by id', () => {
    assert.deepStrictEqual(failureNewSessionStart(projects, folds, { cwd: '/other', projectId: 'other' }), {
      project: 'other',
    });
  });

  it('never rebinds an explicit Project to the cwd-inferred one', () => {
    // The session names `other` although its cwd sits inside the folded worktree: `other` wins, and nothing is folded.
    assert.deepStrictEqual(failureNewSessionStart(projects, folds, { cwd: '/repo-wt', projectId: 'other' }), {
      project: 'other',
    });
  });

  it('starts by cwd alone when no Project owns the session', () => {
    assert.deepStrictEqual(failureNewSessionStart(projects, folds, { cwd: '/nowhere' }), { cwd: '/nowhere' });
  });
});
