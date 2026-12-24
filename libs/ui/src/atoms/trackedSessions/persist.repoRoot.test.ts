/** The persister gives an imported, Project-less row the Project at its cwd's git repo root (a worktree or subfolder maps to it). */
import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import type { HistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { replaceSessionHistory } from '@lib/orchestration/harness/harnessStateTransitions';
import { Effect, Layer } from 'effect';

import { fakeGit } from '../../host/fakeGit.testing.ts';
import type { FakeGitAnswer } from '../../host/fakeGit.testing.ts';
import { CODEX, freshRegistry } from '../fakeAgent.testing.ts';
import { hubRows, seedHub } from '../hubProjects.testing.ts';
import { mockHostLayer } from '../mockHostLayer.testing.ts';
import { afterTrackedWrites, settleTrackedSessionWrites, startTrackedSessions } from './index.ts';

const MAIN = resolve('/repo', 'main');
const WT = resolve('/repo', 'wt');
const WT_PKG = join(WT, 'pkg', 'a');
const LIB = resolve('/lib');
const GIT: Record<string, FakeGitAnswer> = {
  [MAIN]: { commonDir: join(MAIN, '.git'), topLevel: MAIN },
  [WT]: { commonDir: join(MAIN, '.git'), topLevel: WT },
  [WT_PKG]: { commonDir: join(MAIN, '.git'), prefix: 'pkg/a/', topLevel: WT },
};

const importRows = (rows: readonly HistoryEntry[]) =>
  Effect.gen(function* () {
    const registry = yield* freshRegistry;
    const { projects } = yield* seedHub(registry, [{ additionalDirectories: [], cwd: MAIN }]);
    const stop = yield* startTrackedSessions(registry, CODEX);
    yield* Effect.addFinalizer(() =>
      Effect.promise(settleTrackedSessionWrites).pipe(Effect.andThen(Effect.sync(stop))),
    );
    updateHarnessSnapshot(registry, CODEX, current => replaceSessionHistory(current, [...rows]));
    yield* afterTrackedWrites(registry, CODEX);
    return { projectId: projects[0]?.id, rows: yield* hubRows(CODEX) };
  });

describe('the persister resolves the Project of an imported row', () => {
  it.effect('a worktree and a worktree subfolder join the root Project; other Additional directories do not', () =>
    Effect.gen(function* () {
      const { projectId, rows } = yield* importRows([
        { cwd: WT, sessionId: 'wt' },
        { cwd: WT_PKG, sessionId: 'pkg' },
        { additionalDirectories: [LIB], cwd: WT, sessionId: 'other-dirs' },
      ]);
      const byId = Object.fromEntries(rows.map(row => [row.sessionId, row.projectId]));
      assert.deepStrictEqual(byId, { 'other-dirs': null, pkg: projectId, wt: projectId });
      assert.strictEqual(rows.find(row => row.sessionId === 'pkg')?.cwd, WT_PKG);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(mockHostLayer, fakeGit(GIT)))),
  );
});
