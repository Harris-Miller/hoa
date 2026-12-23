// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import type { LegacyBranchImportReport, PeerImportResult, StoreApi } from '@lib/hub/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect, Exit, Layer, Scope } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, describe, expect, it } from 'vitest';

import { makeRecordingAnalytics } from '../../analytics/recordingAnalytics.testing.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { setHubAvailability } from '../../host/hubConnection.ts';
import { installHubStore } from '../../host/hubStore.ts';
import { clearHubWire, hubWireEntries, recordHubWire } from '../../host/hubWireLog.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';
import { HubTab } from './HubTab.tsx';

let scope: Scope.Closeable | undefined;

afterEach(() => {
  cleanup();
  clearHubWire();
  if (scope !== undefined) {
    Effect.runSync(Scope.close(scope, Exit.void));
    scope = undefined;
  }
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

/** Installs a fake Hub store with these requests until the test ends. */
const install = (api: Partial<StoreApi>) => {
  scope = Effect.runSync(Scope.make());
  Effect.runSync(installHubStore(api as StoreApi).pipe(Scope.provide(scope)));
  setHubAvailability({ _tag: 'available' });
};

describe('HubTab Clear', () => {
  it('is disabled while the hub wire log is empty', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Clear' }).hasAttribute('disabled')).toBe(true);
  });

  it('empties the hub wire log', () => {
    mount();
    act(() => {
      recordHubWire('sent', { type: 'register' });
    });
    expect(hubWireEntries()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(hubWireEntries()).toHaveLength(0);
  });
});

const importButton = () => screen.getByRole('button', { name: /Import from HOA Dev|Importing/u });

describe('HubTab import from HOA Dev', () => {
  it('is offered only when the Host allows it', () => {
    mount();
    expect(screen.queryByRole('button', { name: 'Import from HOA Dev' })).toBeNull();
  });

  it('shows progress, then what was added', async () => {
    let finish: ((result: PeerImportResult) => void) | undefined;
    install({
      importFromPeer: () =>
        Effect.callback<PeerImportResult>(resume => {
          finish = result => {
            resume(Effect.succeed(result));
          };
        }),
    });
    mount({ canImportFromDev: true });
    fireEvent.click(importButton());
    expect(importButton().textContent).toContain('Importing...');
    expect(importButton().hasAttribute('disabled')).toBe(true);
    await waitFor(() => {
      expect(finish).toBeDefined();
    });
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
    await screen.findByText('2 sessions, 1 Projects, 0 Workstreams, 0 links added.');
  });

  it('says why nothing could be imported', async () => {
    install({ importFromPeer: () => Effect.succeed({ _tag: 'unavailable', code: 'source-busy', source: 'dev' }) });
    mount({ canImportFromDev: true });
    fireEvent.click(importButton());
    await screen.findByText('The database in ~/.hoa-dev is busy. Try again in a moment.');
  });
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

  it('lists each file and retries the failed ones', async () => {
    const retried: LegacyBranchImportReport = { entries: [{ ...entry, code: null, status: 'imported' }] };
    install({
      legacyBranchImportStatus: () => Effect.succeed({ entries: [entry] }),
      retryLegacyBranchImports: () => Effect.succeed(retried),
    });
    mount({ showLegacyImports: true });
    await screen.findByText('hoa-feature-0a1b2c3d.sqlite');
    screen.getByText('failed');
    fireEvent.click(screen.getByRole('button', { name: 'Retry failed imports' }));
    await screen.findByText('imported');
    expect(screen.queryByRole('button', { name: 'Retry failed imports' })).toBeNull();
  });
});
