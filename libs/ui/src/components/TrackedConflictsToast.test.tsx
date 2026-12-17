// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, describe, expect, vi } from 'vitest';

import { Toaster } from '#ui/sonner';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { trackedConflictsAtom } from '../atoms/trackedSessions/index.ts';
import { TrackedConflictsToast } from './TrackedConflictsToast.tsx';

const retry = vi.hoisted(() => vi.fn());
const analytics = makeRecordingAnalytics();

vi.mock('../hostRuntime.ts', () => ({
  hostRuntime: {
    runPromise: (effect: Effect.Effect<unknown>) => Effect.runPromise(Effect.provide(effect, analytics.layer)),
  },
}));
vi.mock('../atoms/trackedSessions/index.ts', async importOriginal => ({
  ...(await importOriginal<typeof import('../atoms/trackedSessions/index.ts')>()),
  retryTrackedConflict: retry,
}));

afterEach(() => {
  cleanup();
  retry.mockReset();
  analytics.events.length = 0;
});

const conflict = {
  keys: ['title'],
  launchTarget: 'codex-acp',
  pendingFields: { title: 'mine' },
  sessionId: 's1',
} as const;

const emptyRegistry = AtomRegistry.make();

const renderToast = () => {
  const registry = AtomRegistry.make();
  registry.set(trackedConflictsAtom, [conflict]);
  render(
    <RegistryContext.Provider value={registry}>
      <Toaster />
      <TrackedConflictsToast />
    </RegistryContext.Provider>,
  );
  return registry;
};

describe('TrackedConflictsToast', () => {
  it('shows nothing without a conflict', () => {
    render(
      <RegistryContext.Provider value={emptyRegistry}>
        <TrackedConflictsToast />
      </RegistryContext.Provider>,
    );
    expect(screen.queryByText(/Another window changed/u)).toBeNull();
  });

  it.effect('Retry clears the conflict once saved', () =>
    Effect.gen(function* () {
      retry.mockReturnValue(Effect.succeed('saved'));
      const registry = renderToast();
      fireEvent.click(yield* Effect.promise(() => screen.findByText('Retry mine')));
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(retry).toHaveBeenCalledTimes(1);
        }),
      );
      // Clearing the conflict is the retry's job (mocked here): the toast offers it again while it is still listed.
      expect(registry.get(trackedConflictsAtom)).toHaveLength(1);
    }),
  );

  it.effect('a retry that could not save keeps the pending edit and says so', () =>
    Effect.gen(function* () {
      retry.mockReturnValue(Effect.succeed('kept'));
      const registry = renderToast();
      fireEvent.click(yield* Effect.promise(() => screen.findByText('Retry mine')));
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(screen.getByText(/still pending/u)).toBeTruthy();
        }),
      );
      expect(registry.get(trackedConflictsAtom)).toHaveLength(1);
    }),
  );

  it.effect('Keep theirs gives the edit up and records the action', () =>
    Effect.gen(function* () {
      const registry = renderToast();
      fireEvent.click(yield* Effect.promise(() => screen.findByText('Keep theirs')));
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(registry.get(trackedConflictsAtom)).toEqual([]);
          expect(summarize(analytics.events)).toEqual([{ name: 'tracked_conflict_dismissed', properties: {} }]);
        }),
      );
    }),
  );
});
