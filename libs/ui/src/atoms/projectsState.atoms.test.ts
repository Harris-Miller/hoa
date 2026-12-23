import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';

import { directoryProject } from '../host/project.testing.ts';
import { freshRegistry } from './fakeAgent.testing.ts';
import {
  pickerProjectsAtom,
  projectsAtom,
  syncWindowProject,
  windowProjectFolderAtom,
  windowProjectIdAtom,
} from './projectsState.atoms.ts';

describe('syncWindowProject', () => {
  it.effect('uses a Project relocated into a repo subfolder when that folder is opened in VS Code', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const root = resolve('repo');
      const cwd = resolve(root, 'moved');
      const rootProject = directoryProject(root);
      const moved = directoryProject(cwd);
      const withDefaults = directoryProject(cwd, { additionalDirectories: [root] });
      registry.set(windowProjectFolderAtom, root);
      registry.set(projectsAtom, [rootProject, withDefaults]);
      syncWindowProject(registry, { _tag: 'Cwd', cwd });
      assert.strictEqual(registry.get(windowProjectIdAtom), rootProject.id);
      registry.set(projectsAtom, [rootProject, withDefaults, moved]);
      syncWindowProject(registry, { _tag: 'Cwd', cwd });
      assert.strictEqual(registry.get(windowProjectIdAtom), moved.id);
    }).pipe(Effect.scoped),
  );
});

describe('pickerProjectsAtom', () => {
  it.effect('lists pinned Projects first, in pin order, then the rest by name, like Session History', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const first = directoryProject('/a', { name: 'zeta' });
      const latePin = directoryProject('/b', { pinnedAt: 20 });
      const second = directoryProject('/c', { name: 'alpha' });
      const earlyPin = directoryProject('/d', { pinnedAt: 10 });
      registry.set(projectsAtom, [first, latePin, second, earlyPin]);
      assert.deepStrictEqual(
        registry.get(pickerProjectsAtom).map(project => project.id),
        [earlyPin.id, latePin.id, second.id, first.id],
      );
    }).pipe(Effect.scoped),
  );
});
