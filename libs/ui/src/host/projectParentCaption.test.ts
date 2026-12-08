import { assert, describe, it } from '@effect/vitest';

import { directoryProject, workspaceProject } from './project.testing.ts';
import { projectCaption, projectLabelWithCaption } from './projectParentCaption.ts';

describe('projectCaption', () => {
  it('is only present when another Project shares the name (case-insensitive), and then shows where it lives', () => {
    const a = directoryProject('/a/app');
    const b = directoryProject('/b/App');
    const other = directoryProject('/c/other');
    const projects = [a, b, other];
    assert.strictEqual(projectCaption(a, projects), '/a');
    assert.strictEqual(projectCaption(b, projects), '/b');
    assert.isUndefined(projectCaption(other, projects));
  });

  it('compares the stored names, so a renamed Project no longer collides', () => {
    const a = directoryProject('/a/app');
    const b = directoryProject('/b/app', { name: 'Billing' });
    assert.isUndefined(projectCaption(a, [a, b]));
    assert.isUndefined(projectCaption(b, [a, b]));
  });

  it('compares Workspace project names (the file name without extension)', () => {
    const a = directoryProject('/a/app');
    const b = workspaceProject('/b/app.code-workspace');
    const c = workspaceProject('/c/other.code-workspace');
    assert.strictEqual(projectCaption(b, [a, b, c]), '/b');
    assert.strictEqual(projectCaption(a, [a, b, c]), '/a');
    assert.isUndefined(projectCaption(c, [a, b, c]));
  });

  it('tells two same-name Projects at the same path apart by their Additional directories', () => {
    const plain = directoryProject('/a/app');
    const withDirs = directoryProject('/a/app', { additionalDirectories: ['/x/lib', '/y/docs'] });
    assert.strictEqual(projectCaption(plain, [plain, withDirs]), '/a · no additional directories');
    assert.strictEqual(projectCaption(withDirs, [plain, withDirs]), '/a · + /x/lib, /y/docs');
  });

  it('distinguishes Additional directories with the same basename', () => {
    const a = directoryProject('/a/app', { id: 'a', additionalDirectories: ['/x/lib'] });
    const b = directoryProject('/a/app', { id: 'b', additionalDirectories: ['/y/lib'] });
    assert.notStrictEqual(projectCaption(a, [a, b]), projectCaption(b, [a, b]));
  });
});

describe('projectLabelWithCaption', () => {
  it('is the bare name when unique, else the name and its caption', () => {
    const a = directoryProject('/a/app');
    const b = directoryProject('/b/app');
    const other = directoryProject('/c/other');
    assert.strictEqual(projectLabelWithCaption(other, [a, b, other]), 'other');
    assert.strictEqual(projectLabelWithCaption(a, [a, b, other]), 'app — /a');
  });
});
