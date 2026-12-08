import { join } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { defaultSettings } from '@lib/hoa-home';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';

import { directoryProject, workspaceProject } from '../host/project.testing.ts';
import { projectDisplayAtom } from './projects.atoms.ts';
import { pickerProjectsAtom, projectsAtom } from './projectsState.atoms.ts';
import { userSettingsDocumentAtom } from './userSettings/userSettingsDocument.atoms.ts';
import { workspaceFilesAtom } from './workspaceFiles.atoms.ts';

describe('projectDisplayAtom', () => {
  it('includes archived Projects in pickers when Show archived is enabled', () => {
    const registry = AtomRegistry.make();
    const active = directoryProject(join('root', 'a'));
    const archived = { ...directoryProject(join('root', 'b')), archivedAt: 1 };
    registry.set(projectsAtom, [active, archived]);
    assert.deepStrictEqual(registry.get(pickerProjectsAtom), [active]);
    registry.set(userSettingsDocumentAtom, AsyncResult.success({ ...defaultSettings, showArchived: true }));
    assert.deepStrictEqual(registry.get(pickerProjectsAtom), [active, archived]);
  });
  it('shows the name with no caption for a unique name', () => {
    const registry = AtomRegistry.make();
    const alpha = directoryProject('/work/alpha');
    registry.set(projectsAtom, [alpha, directoryProject('/work/beta')]);
    assert.deepStrictEqual(registry.get(projectDisplayAtom(alpha.id)), {
      caption: undefined,
      error: undefined,
      label: 'alpha',
    });
  });

  it('shows where it lives when another Project shares the name, case-insensitively', () => {
    const registry = AtomRegistry.make();
    const app = directoryProject('/work/app');
    registry.set(projectsAtom, [app, directoryProject('/other/App')]);
    assert.deepStrictEqual(registry.get(projectDisplayAtom(app.id)), {
      caption: '/work',
      error: undefined,
      label: 'app',
    });
  });

  it('follows the Projects list as Projects are added, renamed and removed', () => {
    const registry = AtomRegistry.make();
    const app = directoryProject('/work/app');
    const twin = directoryProject('/other/app');
    registry.set(projectsAtom, [app]);
    assert.strictEqual(registry.get(projectDisplayAtom(app.id)).caption, undefined);
    registry.set(projectsAtom, [app, twin]);
    assert.strictEqual(registry.get(projectDisplayAtom(app.id)).caption, '/work');
    registry.set(projectsAtom, [app, { ...twin, name: 'Renamed' }]);
    assert.strictEqual(registry.get(projectDisplayAtom(app.id)).caption, undefined);
    registry.set(projectsAtom, [app]);
    assert.strictEqual(registry.get(projectDisplayAtom(app.id)).caption, undefined);
  });

  it('labels a Workspace project by its name and carries why it is unusable', () => {
    const registry = AtomRegistry.make();
    const ok = workspaceProject('/w/app.code-workspace');
    const bad = workspaceProject('/w/bad.code-workspace');
    registry.set(projectsAtom, [ok, bad]);
    registry.set(workspaceFilesAtom, {
      '/w/app.code-workspace': { _tag: 'Resolved', folders: ['/a'] },
      '/w/bad.code-workspace': { _tag: 'Failed', message: 'The workspace file could not be read' },
    });
    assert.deepStrictEqual(registry.get(projectDisplayAtom(ok.id)), {
      caption: undefined,
      error: undefined,
      label: 'app',
    });
    assert.deepStrictEqual(registry.get(projectDisplayAtom(bad.id)), {
      caption: undefined,
      error: 'The workspace file could not be read',
      label: 'bad',
    });
  });
});
