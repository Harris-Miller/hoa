// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { it } from '@effect/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { toast } from 'sonner';
import { afterEach, describe, expect } from 'vitest';

import { Toaster } from '#ui/sonner';

import { recoveryBackupFailingAtom } from '../atoms/recoveryBackup.atoms.ts';
import { RecoveryBackupWarning } from './RecoveryBackupWarning.tsx';
import { reportClientError } from './reportClientError.ts';

afterEach(() => {
  cleanup();
  toast.dismiss();
});

describe('client error toast', () => {
  it.effect('shows the error message, and a newer error replaces it', () =>
    Effect.gen(function* () {
      render(<Toaster />);
      act(() => {
        reportClientError(new Error('first failure'));
      });
      yield* Effect.promise(() => screen.findByText('first failure'));
      act(() => {
        reportClientError(new Error('second failure'));
      });
      yield* Effect.promise(() => screen.findByText('second failure'));
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(screen.queryByText('first failure')).toBeNull();
        }),
      );
    }),
  );
});

describe('RecoveryBackupWarning', () => {
  it.effect('stays while the backup is failing, offers no dismissal, and clears when it recovers', () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      registry.set(recoveryBackupFailingAtom, true);
      render(
        <RegistryContext.Provider value={registry}>
          <Toaster />
          <RecoveryBackupWarning />
        </RegistryContext.Provider>,
      );
      yield* Effect.promise(() => screen.findByText(/could not refresh its recovery backup/u));
      expect(screen.queryByRole('button', { name: /close/iu })).toBeNull();
      act(() => {
        registry.set(recoveryBackupFailingAtom, false);
      });
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(screen.queryByText(/could not refresh its recovery backup/u)).toBeNull();
        }),
      );
    }),
  );
});
