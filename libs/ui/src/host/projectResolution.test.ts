import { assert, describe, it } from '@effect/vitest';

import { directoryProject, workspaceProject } from './project.testing.ts';
import {
  inferProject,
  isReadyProjectRecord,
  projectLabel,
  projectOfRecord,
  projectPath,
  resolveProject,
} from './projectResolution.ts';
import type { WorkspaceFileStates } from './projectResolution.ts';

const W1 = '/ws/one.code-workspace';
const W2 = '/ws/two.code-workspace';
const states: WorkspaceFileStates = {
  [W1]: { _tag: 'Resolved', folders: ['/a', '/b', '/c'] },
  [W2]: { _tag: 'Failed', message: 'The workspace file could not be read' },
};

describe('resolveProject', () => {
  it('is the identity for a directory Project, carrying its default Additional directories', () => {
    assert.deepStrictEqual(resolveProject(directoryProject('/a'), states), {
      _tag: 'Ready',
      additionalDirectories: [],
      cwd: '/a',
    });
    assert.deepStrictEqual(resolveProject(directoryProject('/a', { additionalDirectories: ['/x'] }), states), {
      _tag: 'Ready',
      additionalDirectories: ['/x'],
      cwd: '/a',
    });
  });

  it('resolves a Workspace project to its first folder, the rest and the file', () => {
    assert.deepStrictEqual(resolveProject(workspaceProject(W1), states), {
      _tag: 'Ready',
      additionalDirectories: ['/b', '/c'],
      cwd: '/a',
      workspaceFile: W1,
    });
  });

  it('is an error when the file failed and pending when it was never read', () => {
    assert.deepStrictEqual(resolveProject(workspaceProject(W2), states), {
      _tag: 'Error',
      message: 'The workspace file could not be read',
    });
    assert.deepStrictEqual(resolveProject(workspaceProject('/x/new.code-workspace'), states), { _tag: 'Pending' });
  });
});

describe('isReadyProjectRecord', () => {
  const app = directoryProject('/a');
  const broken = workspaceProject(W2);

  it('is membership by the stored projectId, and needs the Project to be usable', () => {
    assert.isTrue(isReadyProjectRecord({ projectId: app.id }, [app, broken], states));
    assert.isFalse(isReadyProjectRecord({ projectId: broken.id }, [app, broken], states));
    assert.isFalse(isReadyProjectRecord({}, [app, broken], states));
    assert.isFalse(isReadyProjectRecord({ projectId: 'gone' }, [app, broken], states));
  });
});

describe('inferProject', () => {
  const plain = directoryProject('/a');
  const withDirs = directoryProject('/a', { additionalDirectories: ['/x', '/y'] });
  const workspace = workspaceProject(W1);
  const projects = [plain, withDirs, workspace];

  it("prefers the Workspace project of the record's Workspace file", () => {
    assert.strictEqual(inferProject(projects, { cwd: '/a', workspaceFile: W1 })?.id, workspace.id);
  });

  it('picks the directory Project at its cwd with the same Additional directories, in any order', () => {
    assert.strictEqual(inferProject(projects, { additionalDirectories: ['/y', '/x'], cwd: '/a' })?.id, withDirs.id);
    assert.strictEqual(inferProject(projects, { cwd: '/a' })?.id, plain.id);
  });

  it('in a VS Code window never falls back to a Project with Additional directories the session lacks', () => {
    assert.isUndefined(inferProject([withDirs], { cwd: '/a' }, { windowOnly: true }));
    // `exact` (a chosen directory) matches only the same cwd and Additional directories, never a fallback or a Workspace file.
    assert.isUndefined(inferProject([withDirs], { cwd: '/a' }, { exact: true }));
    assert.isUndefined(inferProject([withDirs], { additionalDirectories: ['/x'], cwd: '/a' }, { exact: true }));
    assert.strictEqual(
      inferProject([withDirs], { additionalDirectories: ['/y', '/x'], cwd: '/a' }, { exact: true })?.id,
      withDirs.id,
    );
    assert.isUndefined(inferProject(projects, { cwd: '/zzz', workspaceFile: W1 }, { exact: true }));
    assert.strictEqual(inferProject(projects, { cwd: '/a' }, { windowOnly: true })?.id, plain.id);
  });

  it('falls back to any directory Project at the cwd, and to none', () => {
    assert.strictEqual(inferProject([withDirs], { cwd: '/a' })?.id, withDirs.id);
    assert.isUndefined(inferProject(projects, { cwd: '/b' }));
    assert.isUndefined(inferProject(projects, { cwd: '/b', workspaceFile: '/other.code-workspace' }));
  });
});

describe('labels and paths', () => {
  it('a Project is labelled by its stored name, and rooted at its directory or Workspace file', () => {
    assert.strictEqual(projectLabel(directoryProject('/a/app', { name: 'Renamed' })), 'Renamed');
    assert.strictEqual(projectPath(directoryProject('/a/app')), '/a/app');
    assert.strictEqual(projectPath(workspaceProject(W1)), W1);
  });
});

describe('projectOfRecord', () => {
  const plain = directoryProject('/a');
  const other = directoryProject('/a', { additionalDirectories: ['/x'] });

  it('uses the stored projectId, not the cwd', () => {
    assert.strictEqual(projectOfRecord([plain, other], { cwd: '/a', projectId: other.id })?.id, other.id);
    assert.strictEqual(projectOfRecord([plain, other], { cwd: '/elsewhere', projectId: plain.id })?.id, plain.id);
  });

  it('does not fall back to cwd when the stored Project is missing', () => {
    assert.isUndefined(projectOfRecord([plain], { cwd: '/a', projectId: 'gone' }));
  });

  it('infers from the cwd only when membership is absent', () => {
    assert.strictEqual(projectOfRecord([plain], { cwd: '/a' })?.id, plain.id);
  });
});
