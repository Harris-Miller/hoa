// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest';
import type { Analytics } from '@lib/context-services';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach, describe, expect, vi } from 'vitest';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { theme } from '../theme/themes.ts';
import { NodePrerequisiteGate } from './NodePrerequisiteGate.tsx';

const runtime = vi.hoisted(() => ({ runPromise: vi.fn() }));

vi.mock('../hostRuntime.ts', () => ({ hostRuntime: runtime }));
vi.mock('../host/nodePrerequisite.ts', async importOriginal => ({
  ...(await importOriginal<typeof import('../host/nodePrerequisite.ts')>()),
  checkNodePrerequisite: () => Effect.succeed({ node: { _tag: 'Missing' }, npm: { _tag: 'Missing' } }),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const missing = { node: { _tag: 'missing' }, npm: { _tag: 'missing' } };

const renderGate = (host: 'desktop' | 'vscode', onExit = vi.fn()) =>
  render(
    <ThemeProvider theme={theme}>
      <NodePrerequisiteGate host={host} onExit={onExit}>
        <div>Ready</div>
      </NodePrerequisiteGate>
    </ThemeProvider>,
  );

describe('NodePrerequisiteGate', () => {
  it.effect('on desktop a failing Bundled Node blocks with reinstall copy, Retry and Quit, no download', () =>
    Effect.gen(function* () {
      const onExit = vi.fn();
      runtime.runPromise.mockResolvedValue(missing);
      renderGate('desktop', onExit);
      yield* Effect.promise(() => screen.findByText("HOA's Bundled Node failed to start"));
      expect(screen.getByText(/Reinstall HOA/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Download Node.js' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Quit' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(onExit).toHaveBeenCalledOnce();
        }),
      );
    }),
  );

  it.effect('Retry and Quit each capture their catalog event', () =>
    Effect.gen(function* () {
      const recording = makeRecordingAnalytics();
      // Run the real effects against the recording Analytics; the node/npm probe itself is stubbed (see vi.mock).
      runtime.runPromise.mockImplementation((effect: Effect.Effect<unknown, never, Analytics>) =>
        Effect.runPromise(Effect.provide(effect, recording.layer)),
      );
      const onExit = vi.fn();
      renderGate('desktop', onExit);
      yield* Effect.promise(() => screen.findByText("HOA's Bundled Node failed to start"));
      assert.deepStrictEqual(recording.events, []);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      yield* Effect.promise(() => screen.findByRole('button', { name: 'Quit' }));
      fireEvent.click(screen.getByRole('button', { name: 'Quit' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(onExit).toHaveBeenCalledOnce();
        }),
      );
      assert.deepStrictEqual(
        summarize(recording.events).map(event => event.name),
        ['bundled_node_retried', 'bundled_node_quit'],
      );
    }),
  );

  it.effect('in VS Code a missing Node still offers the download', () =>
    Effect.gen(function* () {
      runtime.runPromise.mockResolvedValue(missing);
      renderGate('vscode');
      yield* Effect.promise(() => screen.findByText('Node.js required'));
      expect(screen.getByRole('button', { name: 'Download Node.js' })).toBeTruthy();
    }),
  );
});
