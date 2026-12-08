// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { advertise, CLAUDE, CODEX, connectFakeAgent, enableProviders } from '../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { projectsAtom } from '../../atoms/projectsState.atoms.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { directoryProject } from '../../host/project.testing.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { ImportSessionsPanel } = await import('./ImportSessionsPanel.tsx');

afterEach(cleanup);

const listedRow = (sessionId: string, title: string, lastPromptAt: string) => ({
  _meta: { jetbrains: { air: { lastPromptAt } } },
  cwd: '/proj',
  sessionId,
  title,
});

const renderPanel = (onDone: () => void, supportsList = true) => {
  const registry = AtomRegistry.make();
  enableProviders(registry, [CODEX]);
  // Desktop: Import confirms only into a Project still in the Projects list.
  const project = directoryProject('/proj');
  registry.set(projectsAtom, [project]);
  advertise(
    registry,
    CODEX,
    supportsList
      ? { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } }
      : { agentCapabilities: { loadSession: true } },
  );
  render(
    <RegistryContext.Provider value={registry}>
      <ImportSessionsPanel onClientError={vi.fn()} onDone={onDone} projectId={project.id} />
    </RegistryContext.Provider>,
  );
  return registry;
};

const connectWithRows = Effect.gen(function* () {
  yield* connectFakeAgent(CODEX, {
    agent: {
      'session/list': () =>
        Effect.succeed({
          sessions: [
            listedRow('a', 'Older chat', '2026-01-01T00:00:00Z'),
            listedRow('b', 'Newer chat', '2026-01-02T00:00:00Z'),
          ],
        }),
      'session/load': () => Effect.succeed({ configOptions: [] }),
    },
  });
});

describe('ImportSessionsPanel', () => {
  it.effect('refreshes when the connected agent changes its list capability', () =>
    Effect.gen(function* () {
      yield* connectWithRows;
      const registry = renderPanel(vi.fn(), false);
      yield* Effect.promise(() => waitFor(() => screen.getByText('Codex does not support listing sessions.')));
      advertise(registry, CODEX, { agentCapabilities: { sessionCapabilities: { list: {} } } });
      yield* Effect.promise(() => waitFor(() => screen.getByRole('button', { name: 'Newer chat' })));
      advertise(registry, CODEX, {});
      yield* Effect.promise(() => waitFor(() => screen.getByText('Codex does not support listing sessions.')));
      assert.isNull(screen.queryByRole('button', { name: 'Newer chat' }));
      cleanup();
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('refreshes only the changed connection without advancing another target', () =>
    Effect.gen(function* () {
      const cursors: (string | undefined)[] = [];
      yield* connectFakeAgent(CODEX, {
        agent: {
          'session/list': ({ cursor }: { cursor?: string }) => {
            cursors.push(cursor);
            return Effect.succeed({
              nextCursor: cursor === undefined ? 'next' : undefined,
              sessions: [listedRow(cursor ?? 'first', cursor ?? 'First page', '2026-01-01T00:00:00Z')],
            });
          },
        },
      });
      yield* connectFakeAgent(CLAUDE, {
        agent: {
          'session/list': () =>
            Effect.succeed({ sessions: [listedRow('claude', 'Claude page', '2026-01-01T00:00:00Z')] }),
        },
      });
      const registry = renderPanel(vi.fn());
      enableProviders(registry, [CODEX, CLAUDE]);
      yield* Effect.promise(() => waitFor(() => screen.getByRole('button', { name: 'First page' })));
      assert.deepStrictEqual(cursors, [undefined]);
      advertise(registry, CLAUDE, { agentCapabilities: { sessionCapabilities: { list: {} } } });
      yield* Effect.promise(() => waitFor(() => screen.getByRole('button', { name: 'Claude page' })));
      assert.deepStrictEqual(cursors, [undefined]);
      assert.isNull(screen.queryByRole('button', { name: 'next' }));
      cleanup();
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('shows unsupported without a retry', () =>
    Effect.gen(function* () {
      yield* connectWithRows;
      const registry = renderPanel(vi.fn(), false);
      yield* Effect.promise(() => waitFor(() => screen.getByText('Codex does not support listing sessions.')));
      assert.isNull(screen.queryByText(/Retry/));
      cleanup();
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('lists rows newest first, filters by typing, and the back arrow returns', () =>
    Effect.gen(function* () {
      yield* connectWithRows;
      const onDone = vi.fn();
      const registry = renderPanel(onDone);

      yield* Effect.promise(() => waitFor(() => screen.getByRole('button', { name: 'Newer chat' })));
      const titles = screen.getAllByRole('button').map(node => node.getAttribute('aria-label'));
      assert.isBelow(titles.indexOf('Newer chat'), titles.indexOf('Older chat'));

      fireEvent.change(screen.getByLabelText('Search sessions to import'), { target: { value: 'older' } });
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isNull(screen.queryByRole('button', { name: 'Newer chat' }));
        }),
      );
      assert.isNotNull(screen.queryByRole('button', { name: 'Older chat' }));

      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      assert.strictEqual(onDone.mock.calls.length, 1);
      cleanup();
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('clicking a row shows confirm; confirming imports it and returns', () =>
    Effect.gen(function* () {
      yield* connectWithRows;
      const onDone = vi.fn();
      const registry = renderPanel(onDone);

      yield* Effect.promise(() => waitFor(() => screen.getByRole('button', { name: 'Newer chat' })));
      assert.isNull(screen.queryByRole('button', { name: 'confirm' }));
      fireEvent.click(screen.getByRole('button', { name: 'Newer chat' }));
      fireEvent.click(screen.getByRole('button', { name: 'confirm' }));

      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(onDone.mock.calls.length, 1);
        }),
      );
      cleanup();
      registry.dispose();
    }).pipe(Effect.scoped),
  );
});
