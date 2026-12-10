// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { bindHostRuntime, createHostRuntime } from '@lib/ui/host-runtime';
import { mockHostLayer, runAtomFn, seedHub } from '@lib/ui/testing';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

bindHostRuntime(createHostRuntime(mockHostLayer));
const {
  ensureVirtualSessionAtomFn,
  failureNewSessionStart,
  projectFoldsAtom,
  projectsAtom,
  refreshProjects,
  theme,
  virtualSessionAtom,
  worktreeFoldsAtom,
} = await import('@lib/ui');
const { NewSessionLauncher } = await import('./NewSessionLauncher.tsx');

afterEach(cleanup);

/** A repo's primary Project, its folded linked-worktree Project, and an unrelated one; "New Session" from a failed worktree session. */
const mount = Effect.fnUntraced(function* () {
  const registry = AtomRegistry.make();
  const { projects } = yield* seedHub(registry, ['/repo', '/repo-wt', '/other']);
  const [main, wt, other] = projects;
  yield* refreshProjects(registry).pipe(Effect.orDie);
  registry.set(worktreeFoldsAtom, new Map([[wt.id, main.id]]));
  registry.mount(projectFoldsAtom);
  const errors: unknown[] = [];
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <NewSessionLauncher
          onClientError={error => {
            errors.push(error);
          }}
        />
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  // What SessionFailureRow's "New Session" does for a session that ran in a subfolder of the linked worktree.
  const start = failureNewSessionStart(registry.get(projectsAtom), registry.get(projectFoldsAtom), {
    cwd: '/repo-wt/sub',
    projectId: wt.id,
  });
  yield* runAtomFn(registry, ensureVirtualSessionAtomFn, start).pipe(Effect.orDie);
  return { errors, main, other, registry, wt };
});

const pill = (name: string) => screen.getByRole('button', { name });

describe('New Session from a failed folded-worktree session', () => {
  it.effect('keeps the worktree cwd and shows the primary pill selected (the linked one is hidden)', () =>
    Effect.gen(function* () {
      const { registry, wt } = yield* mount();
      const blob = registry.get(virtualSessionAtom);
      assert.strictEqual(blob?.cwd, '/repo-wt/sub');
      assert.strictEqual(blob?.projectId, wt.id);
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(pill('repo').getAttribute('aria-pressed'), 'true');
        }),
      );
      assert.strictEqual(pill('other').getAttribute('aria-pressed'), 'false');
      assert.isNull(screen.queryByRole('button', { name: 'repo-wt' }));
    }).pipe(Effect.scoped),
  );

  it.effect('picking the already-shown primary pill is a no-op that keeps the worktree cwd', () =>
    Effect.gen(function* () {
      const { errors, registry, wt } = yield* mount();
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isFalse((pill('repo') as HTMLButtonElement).disabled);
        }),
      );
      fireEvent.click(pill('repo'));
      yield* Effect.promise(
        () =>
          new Promise(resolve => {
            setTimeout(resolve, 20);
          }),
      );
      assert.strictEqual(registry.get(virtualSessionAtom)?.cwd, '/repo-wt/sub');
      assert.strictEqual(registry.get(virtualSessionAtom)?.projectId, wt.id);
      assert.deepStrictEqual(errors, []);
    }).pipe(Effect.scoped),
  );

  it.effect('picking another Project switches the draft to it', () =>
    Effect.gen(function* () {
      const { other, registry } = yield* mount();
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isFalse((pill('other') as HTMLButtonElement).disabled);
        }),
      );
      fireEvent.click(pill('other'));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(registry.get(virtualSessionAtom)?.projectId, other.id);
        }),
      );
      assert.strictEqual(registry.get(virtualSessionAtom)?.cwd, '/other');
      assert.strictEqual(pill('other').getAttribute('aria-pressed'), 'true');
    }).pipe(Effect.scoped),
  );
});
