import { join } from 'node:path';

// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach } from 'vitest';

import { CODEX } from '../../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { DirectoryPickerContext } from '../../DirectoryPickerContext.tsx';
import { renderInSessionChatSurface } from '../sessionChatSurface.testing.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('../SessionChatSurfaceProvider.tsx');
const { ForkDialog } = await import('./ForkDialog.tsx');

afterEach(cleanup);

const extraDirectory = join('x', 'extra');

const renderPicker = ({ onClose }: { onClose: () => void }) => (
  <button onClick={onClose} type="button">
    Cancel picker
  </button>
);

const mount = () =>
  renderInSessionChatSurface(
    <SessionChatSurfaceProvider onClientError={() => undefined}>
      <DirectoryPickerContext.Provider value={renderPicker}>
        <ForkDialog launchTarget={CODEX} onClose={() => undefined} />
      </DirectoryPickerContext.Provider>
    </SessionChatSurfaceProvider>,
    { session: { additionalDirectories: [extraDirectory] } },
  );

describe('ForkDialog', () => {
  it.effect('returns focus to the directories button after the nested editor and picker close', () =>
    Effect.gen(function* () {
      const { registry } = yield* mount();
      const open = yield* Effect.promise(() => screen.findByRole('button', { name: /director/i }));
      open.focus();
      fireEvent.click(open);
      yield* Effect.promise(() => screen.findByRole('button', { name: 'Save' }));
      const add = screen.getByRole('button', { name: 'Add directory…' });
      add.focus();
      fireEvent.click(add);
      fireEvent.click(yield* Effect.promise(() => screen.findByRole('button', { name: 'Cancel picker' })));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(document.activeElement, screen.getByRole('button', { name: 'Add directory…' }));
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      const back = yield* Effect.promise(() => screen.findByRole('button', { name: 'Fork' }));
      assert.isNotNull(back);
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.strictEqual(document.activeElement, screen.getByRole('button', { name: /director/i }));
        }),
      );
      registry.dispose();
    }),
  );
});
