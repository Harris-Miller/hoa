// @vitest-environment happy-dom
import { it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect, Exit, Option } from 'effect';
import { afterEach, describe, expect, vi } from 'vitest';

import { theme } from '../theme/themes.ts';
import { FdPrerequisiteGate } from './FdPrerequisiteGate.tsx';

const runtime = vi.hoisted(() => ({ runPromise: vi.fn(), runPromiseExit: vi.fn() }));

vi.mock('../hostRuntime.ts', () => ({ hostRuntime: runtime }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('FdPrerequisiteGate', () => {
  it.effect('continues on a later launch when fd is available', () =>
    Effect.gen(function* () {
      runtime.runPromiseExit.mockResolvedValueOnce(Exit.succeed({ found: Option.some('fd'), platform: 'win32' }));
      render(
        <ThemeProvider theme={theme}>
          <FdPrerequisiteGate host="desktop" onExit={vi.fn()}>
            <div>Ready</div>
          </FdPrerequisiteGate>
        </ThemeProvider>,
      );
      yield* Effect.promise(() => screen.findByText('Ready'));
      expect(screen.queryByRole('dialog')).toBeNull();
    }),
  );

  it.effect('cannot be dismissed with Escape or an outside press', () =>
    Effect.gen(function* () {
      runtime.runPromiseExit.mockResolvedValueOnce(Exit.succeed({ found: Option.none(), platform: 'win32' }));
      render(
        <FdPrerequisiteGate host="desktop" onExit={vi.fn()}>
          <div>Ready</div>
        </FdPrerequisiteGate>,
      );
      const dialog = yield* Effect.promise(() => screen.findByRole('dialog'));
      fireEvent.keyDown(dialog, { key: 'Escape' });
      fireEvent.pointerDown(document.body);
      fireEvent.click(document.body);
      expect(screen.getByRole('dialog')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
      expect(screen.queryByText('Ready')).toBeNull();
    }),
  );

  for (const host of ['desktop', 'vscode'] as const) {
    it.effect(`offers ${host} restart guidance after installation`, () =>
      Effect.gen(function* () {
        const onExit = vi.fn();
        runtime.runPromiseExit
          .mockResolvedValueOnce(Exit.succeed({ found: Option.none(), platform: 'win32' }))
          .mockResolvedValueOnce(Exit.succeed(undefined));
        runtime.runPromise.mockResolvedValueOnce(Option.none());
        render(
          <ThemeProvider theme={theme}>
            <FdPrerequisiteGate host={host} onExit={onExit}>
              <div>Ready</div>
            </FdPrerequisiteGate>
          </ThemeProvider>,
        );

        yield* Effect.promise(() => screen.findByRole('button', { name: 'winget install sharkdp.fd' }));
        expect(screen.getByText(/If fd is already installed/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'winget install sharkdp.fd' }));
        yield* Effect.promise(() =>
          waitFor(() => {
            expect(
              screen.getByText(
                host === 'vscode'
                  ? 'fd was installed. Fully quit and reopen VS Code to use it.'
                  : 'fd was installed. Restart the application to use it.',
              ),
            ).toBeTruthy();
          }),
        );
        expect(screen.queryByRole('button', { name: 'winget install sharkdp.fd' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: host === 'vscode' ? 'Close sidebar' : 'Exit' }));
        expect(onExit).toHaveBeenCalledOnce();
      }),
    );
  }
});
