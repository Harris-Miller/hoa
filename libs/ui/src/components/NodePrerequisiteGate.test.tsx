// @vitest-environment happy-dom
import { it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach, describe, expect, vi } from 'vitest';

import { theme } from '../theme/themes.ts';
import { NodePrerequisiteGate } from './NodePrerequisiteGate.tsx';

const runtime = vi.hoisted(() => ({ runPromise: vi.fn() }));

vi.mock('../hostRuntime.ts', () => ({ hostRuntime: runtime }));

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
      yield* Effect.promise(() => screen.findByText("HOA's built-in Node failed to start"));
      expect(screen.getByText(/Reinstall HOA/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Download Node.js' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Quit' }));
      expect(onExit).toHaveBeenCalledOnce();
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
