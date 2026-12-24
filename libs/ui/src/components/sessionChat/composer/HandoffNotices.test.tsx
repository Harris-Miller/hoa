// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { Effect, Redacted } from 'effect';
import { afterEach } from 'vitest';

import { CODEX } from '../../../atoms/fakeAgent.testing.ts';
import {
  handoffRunningAtom,
  handoffSourceKey,
  handoffSourcesAtom,
  updateHandoffSource,
} from '../../../atoms/handoffState.atoms.ts';
import type { HandoffPending } from '../../../atoms/handoffState.atoms.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { renderInSessionChatSurface } from '../sessionChatSurface.testing.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('../SessionChatSurfaceProvider.tsx');
const { HandoffNotices } = await import('./HandoffNotices.tsx');

afterEach(cleanup);

const pending: HandoffPending = {
  delivery: {
    additionalDirectories: [],
    background: false,
    configValues: {},
    cwd: '/proj',
    directoriesEdited: false,
    mode: 'continue',
    planFile: undefined,
    seedText: 'Review it.',
    targetLaunchTarget: CODEX,
    workspaceFile: undefined,
  },
  document: Redacted.make('the saved plan'),
  failure: { message: 'boom', stage: 'prompt' },
  retrying: false,
};

const mount = Effect.fnUntraced(function* (state: { archiveOffer: boolean; pending?: HandoffPending }) {
  const mounted = yield* renderInSessionChatSurface(
    <SessionChatSurfaceProvider onClientError={() => undefined}>
      <HandoffNotices />
    </SessionChatSurfaceProvider>,
    {},
  );
  updateHandoffSource(mounted.registry, handoffSourceKey(CODEX, 's1'), () => ({ cwd: '/proj', ...state }));
  // The notice renders once the atom write reaches React.
  if (state.archiveOffer || state.pending !== undefined) {
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.isTrue(screen.queryByRole('alert') !== null || screen.queryByRole('status') !== null);
      }),
    );
  }
  return mounted;
});

describe('HandoffNotices', () => {
  it.effect('renders nothing without a saved retry or archive offer', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ archiveOffer: false });
      assert.isNull(screen.queryByRole('alert'));
      assert.isNull(screen.queryByRole('status'));
      registry.dispose();
    }),
  );

  it.effect('names the failing stage and the agent error, and shows the saved document on request', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ archiveOffer: false, pending });
      const alert = screen.getByRole('alert');
      assert.include(alert.textContent, 'Sending the handoff to the new session failed: boom');
      assert.isNull(screen.queryByText('the saved plan'));
      fireEvent.click(screen.getByRole('button', { name: 'View document' }));
      assert.isNotNull(screen.getByText('the saved plan'));
      registry.dispose();
    }),
  );

  it.effect('disables Retry while a Handoff or retry runs', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ archiveOffer: false, pending });
      assert.isFalse(screen.getByRole('button', { name: 'Retry handoff' }).hasAttribute('disabled'));
      registry.set(handoffRunningAtom, true);
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isTrue(screen.getByRole('button', { name: 'Retry handoff' }).hasAttribute('disabled'));
        }),
      );
      registry.dispose();
    }),
  );

  it.effect('retries from the notice, with the saved choices, and keeps the saved retry on another failure', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ archiveOffer: false, pending });
      fireEvent.click(screen.getByRole('button', { name: 'Retry handoff' }));
      // No connected target here: the attempt fails at creation and the notice stays, with the new stage.
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.include(screen.getByRole('alert').textContent, 'Creating the new session failed');
        }),
      );
      assert.isDefined(registry.get(handoffSourcesAtom)[handoffSourceKey(CODEX, 's1')].pending);
      registry.dispose();
    }),
  );

  it.effect('confirms before Dismiss discards the saved document', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ archiveOffer: false, pending });
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isNull(screen.queryByText('Discard the saved Handoff?'));
        }),
      );
      assert.isNotNull(screen.getByRole('alert'));

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
      assert.isNull(screen.queryByRole('alert'));
      assert.deepStrictEqual(registry.get(handoffSourcesAtom), {});
      registry.dispose();
    }),
  );

  it.effect('offers to archive after a completed Handoff; Dismiss clears only the offer', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ archiveOffer: true, pending });
      assert.isNotNull(screen.getByRole('status'));
      fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[1]);
      assert.isNull(screen.queryByRole('status'));
      assert.isNotNull(screen.getByRole('alert'));
      registry.dispose();
    }),
  );

  it.effect('Archive runs the existing archive action, then closes the offer', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount({ archiveOffer: true });
      fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isNull(screen.queryByRole('status'));
        }),
      );
      assert.deepStrictEqual(registry.get(handoffSourcesAtom), {});
      registry.dispose();
    }),
  );
});
