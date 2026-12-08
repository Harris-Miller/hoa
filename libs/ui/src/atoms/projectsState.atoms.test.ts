import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';

import { directoryProject } from '../host/project.testing.ts';
import { freshRegistry } from './fakeAgent.testing.ts';
import { pickerProjectsAtom, projectsAtom } from './projectsState.atoms.ts';

describe('pickerProjectsAtom', () => {
  it.effect('lists pinned Projects first, in pin order, and keeps the hub order for the rest', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const first = directoryProject('/a');
      const latePin = directoryProject('/b', { pinnedAt: 20 });
      const second = directoryProject('/c');
      const earlyPin = directoryProject('/d', { pinnedAt: 10 });
      registry.set(projectsAtom, [first, latePin, second, earlyPin]);
      assert.deepStrictEqual(
        registry.get(pickerProjectsAtom).map(project => project.id),
        [earlyPin.id, latePin.id, first.id, second.id],
      );
    }).pipe(Effect.scoped),
  );
});
