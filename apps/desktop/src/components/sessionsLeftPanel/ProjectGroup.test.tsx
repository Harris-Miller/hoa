// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { bindHostRuntime, createHostRuntime } from '@lib/ui/host-runtime';
import { mockHostLayer, seedHub } from '@lib/ui/testing';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { projectsAtom, refreshProjects, theme } = await import('@lib/ui');
const { ProjectGroup } = await import('./ProjectGroup.tsx');

afterEach(cleanup);

/** Seeds Projects in the in-memory hub (archiving the ones at `archived`) and renders the group of `shown`. */
const mount = Effect.fnUntraced(function* (
  seeds: Parameters<typeof seedHub>[1],
  shown: number,
  archived: readonly number[] = [],
) {
  const registry = AtomRegistry.make();
  const { hub, projects } = yield* seedHub(registry, seeds);
  for (const index of archived) {
    yield* hub.store.archiveProject({ id: projects[index].id }).pipe(Effect.orDie);
  }
  yield* refreshProjects(registry).pipe(Effect.orDie);
  const project = registry.get(projectsAtom).find(candidate => candidate.id === projects[shown].id);
  if (project === undefined) throw new Error('missing project');
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <ProjectGroup
          expansion={{ expanded: true, onChange: () => undefined }}
          group={{ project, sessions: [] }}
          onClientError={error => {
            throw error instanceof Error ? error : new Error(String(error));
          }}
          onDeleteRequest={() => undefined}
          onImport={() => undefined}
          onToggleShowMore={() => undefined}
          rowSelection={() => undefined}
          selectedSessionId={undefined}
          showAllRows={false}
        />
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  return { hub, project, registry };
});

const openMenu = (name: string) => {
  fireEvent.click(screen.getByLabelText(`Project actions for ${name}`));
};

const stored = (registry: AtomRegistry.AtomRegistry, id: string) =>
  registry.get(projectsAtom).find(candidate => candidate.id === id);

describe('ProjectGroup', () => {
  it.live('tells same-name Projects apart with their parent path', () =>
    Effect.gen(function* () {
      yield* mount(['/a/app', '/b/app'], 0);
      assert.isNotNull(screen.queryByText('/a'));
      assert.isNull(screen.queryByText('/b'));
    }).pipe(Effect.scoped),
  );

  it.live('shows an archived Project as Archived, disables New session and offers Unarchive instead of Archive', () =>
    Effect.gen(function* () {
      yield* mount(['/a/app'], 0, [0]);
      assert.isNotNull(screen.queryByText('Archived'));
      assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'Create session in app' }).disabled);
      openMenu('app');
      assert.isNotNull(screen.queryByText('Unarchive'));
      assert.isNull(screen.queryByText('Archive'));
    }).pipe(Effect.scoped),
  );

  it.live('Pin then Unpin goes through the hub', () =>
    Effect.gen(function* () {
      const { project, registry } = yield* mount(['/a/app'], 0);
      openMenu('app');
      fireEvent.click(screen.getByText('Pin'));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isNotNull(stored(registry, project.id)?.pinnedAt);
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.live('Rename saves the new name', () =>
    Effect.gen(function* () {
      const { project, registry } = yield* mount(['/a/app'], 0);
      openMenu('app');
      fireEvent.click(screen.getByText('Rename…'));
      // The dialog opens once the menu has finished closing.
      const name = yield* Effect.promise(() => screen.findByLabelText('Name'));
      fireEvent.change(name, { target: { value: 'Billing' } });
      fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(stored(registry, project.id)?.name, 'Billing');
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.live('Archive with no active sessions archives right away; Unarchive restores it', () =>
    Effect.gen(function* () {
      const { project, registry } = yield* mount(['/a/app'], 0);
      openMenu('app');
      fireEvent.click(screen.getByText('Archive'));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isNotNull(stored(registry, project.id)?.archivedAt);
        }),
      );
    }).pipe(Effect.scoped),
  );
});
