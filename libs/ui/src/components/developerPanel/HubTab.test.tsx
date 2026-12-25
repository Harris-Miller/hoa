// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { LegacyBranchImportReport, PeerImportResult, StoreApi } from '@lib/orchestration/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect, Layer } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { makeRecordingAnalytics } from '../../analytics/recordingAnalytics.testing.ts';
import { freshRegistry } from '../../atoms/fakeAgent.testing.ts';
import { hydrateHarnessCaches, settleHarnessSync } from '../../atoms/harnessHydration.ts';
import { seedHub } from '../../atoms/hubProjects.testing.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { projectsAtom } from '../../atoms/projectsState.atoms.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { setHubAvailability } from '../../host/hubConnection.ts';
import { emitHubStoreChange, installHubStore } from '../../host/hubStore.ts';
import { clearHubWire, hubWireEntries, recordHubWire } from '../../host/hubWireLog.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';
import { HubTab } from './HubTab.tsx';

afterEach(() => {
  cleanup();
  clearHubWire();
});

const registry = AtomRegistry.make();

const recording = makeRecordingAnalytics();
bindHostRuntime(createHostRuntime(Layer.merge(mockHostLayer, recording.layer)));

const mount = (props: Parameters<typeof HubTab>[0] = {}) =>
  render(
    <RegistryContext.Provider value={registry}>
      <HubTab {...props} />
    </RegistryContext.Provider>,
  );

/** Installs a fake Hub store with these requests for the test's Scope. */
const install = (api: Partial<StoreApi>) =>
  installHubStore(api as StoreApi).pipe(
    Effect.andThen(
      Effect.sync(() => {
        setHubAvailability({ _tag: 'available' });
      }),
    ),
  );

describe('HubTab Clear', () => {
  it('is disabled while the hub wire log is empty', () => {
    mount();
    assert.isTrue(screen.getByRole('button', { name: 'Clear' }).hasAttribute('disabled'));
  });

  it('empties the hub wire log', () => {
    mount();
    act(() => {
      recordHubWire('sent', { type: 'register' });
    });
    assert.lengthOf(hubWireEntries(), 1);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    assert.lengthOf(hubWireEntries(), 0);
  });
});

const importButton = () => screen.getByRole('button', { name: /Import from HOA Dev|Importing/u });

describe('HubTab import from HOA Dev', () => {
  it('is offered only when the Host allows it', () => {
    mount();
    assert.isNull(screen.queryByRole('button', { name: 'Import from HOA Dev' }));
  });

  it.effect('shows progress, then what was added', () =>
    Effect.gen(function* () {
      let finish: ((result: PeerImportResult) => void) | undefined;
      yield* install({
        importFromPeer: () =>
          Effect.callback<PeerImportResult>(resume => {
            finish = result => {
              resume(Effect.succeed(result));
            };
          }),
      });
      mount({ canImportFromDev: true });
      fireEvent.click(importButton());
      assert.include(importButton().textContent, 'Importing...');
      assert.isTrue(importButton().hasAttribute('disabled'));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isDefined(finish);
        }),
      );
      act(() => {
        finish?.({
          _tag: 'imported',
          linksAdded: 0,
          projectsAdded: 1,
          sessionsAdded: 2,
          sessionsSkippedExisting: 0,
          sessionsSkippedRemoved: 0,
          source: 'dev',
          sourceState: 'running',
          workstreamsAdded: 0,
        });
      });
      yield* Effect.promise(() => screen.findByText('2 sessions, 1 Projects, 0 Workstreams, 0 links added.'));
    }).pipe(Effect.scoped),
  );

  it.effect('an open window shows the imported Projects once the hub commits', () =>
    Effect.gen(function* () {
      const windowRegistry = yield* freshRegistry;
      const { hub } = yield* seedHub(windowRegistry);
      yield* install({
        ...hub.store,
        importFromPeer: () =>
          hub.store
            .createProject({ _tag: 'directory', additionalDirectories: [], cwd: '/work/app', name: 'From HOA Dev' })
            .pipe(
              Effect.orDie,
              Effect.tap(project =>
                Effect.sync(() => {
                  emitHubStoreChange({ ids: [project.id], kind: 'projects' });
                }),
              ),
              Effect.as({
                _tag: 'imported' as const,
                linksAdded: 0,
                projectsAdded: 1,
                sessionsAdded: 0,
                sessionsSkippedExisting: 0,
                sessionsSkippedRemoved: 0,
                source: 'dev' as const,
                sourceState: 'stopped' as const,
                workstreamsAdded: 0,
              }),
            ),
      });
      const stop = yield* hydrateHarnessCaches(windowRegistry).pipe(
        Effect.provide(Layer.mergeAll(mockHostLayer, mapFsTestServices(new Map()))),
      );
      yield* Effect.addFinalizer(() => Effect.sync(stop));
      yield* Effect.promise(settleHarnessSync);
      assert.lengthOf(windowRegistry.get(projectsAtom), 0);
      mount({ canImportFromDev: true });
      fireEvent.click(importButton());
      yield* Effect.promise(() => screen.findByText('0 sessions, 1 Projects, 0 Workstreams, 0 links added.'));
      yield* Effect.promise(settleHarnessSync);
      assert.deepStrictEqual(
        windowRegistry.get(projectsAtom).map(project => project.name),
        ['From HOA Dev'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('says why nothing could be imported', () =>
    Effect.gen(function* () {
      yield* install({
        importFromPeer: () => Effect.succeed({ _tag: 'unavailable', code: 'source-busy', source: 'dev' }),
      });
      mount({ canImportFromDev: true });
      fireEvent.click(importButton());
      yield* Effect.promise(() => screen.findByText('The database in ~/.hoa-dev is busy. Try again in a moment.'));
    }).pipe(Effect.scoped),
  );
});

describe('HubTab legacy branch imports', () => {
  const entry = {
    code: 'database-damaged',
    filename: 'hoa-feature-0a1b2c3d.sqlite',
    linksAdded: 0,
    projectsAdded: 0,
    sessionsAdded: 0,
    status: 'failed',
    updatedAt: 0,
    workstreamsAdded: 0,
  } as const;
  const imported: LegacyBranchImportReport = { entries: [{ ...entry, code: null, status: 'imported' }] };
  const retryButton = () => screen.queryByRole('button', { name: 'Retry failed imports' });

  it.effect('lists each file and retries the failed ones', () =>
    Effect.gen(function* () {
      yield* install({
        legacyBranchImportStatus: () => Effect.succeed({ entries: [entry] }),
        retryLegacyBranchImports: () => Effect.succeed(imported),
      });
      mount({ showLegacyImports: true });
      yield* Effect.promise(() => screen.findByText('hoa-feature-0a1b2c3d.sqlite'));
      screen.getByText('failed');
      fireEvent.click(screen.getByRole('button', { name: 'Retry failed imports' }));
      yield* Effect.promise(() => screen.findByText('imported'));
      assert.isNull(retryButton());
    }).pipe(Effect.scoped),
  );

  it.effect('says when a retry fails, and rereads when the rows change', () =>
    Effect.gen(function* () {
      let report: LegacyBranchImportReport = { entries: [entry] };
      yield* install({
        legacyBranchImportStatus: () => Effect.sync(() => report),
        retryLegacyBranchImports: () => Effect.die('boom'),
      });
      mount({ showLegacyImports: true });
      fireEvent.click(yield* Effect.promise(() => screen.findByRole('button', { name: 'Retry failed imports' })));
      yield* Effect.promise(() => screen.findByText('The retry failed. Check the HOA logs.'));
      report = imported;
      act(() => {
        emitHubStoreChange({ ids: [], kind: 'legacyImports' });
      });
      yield* Effect.promise(() => screen.findByText('imported'));
    }).pipe(Effect.scoped),
  );
});
