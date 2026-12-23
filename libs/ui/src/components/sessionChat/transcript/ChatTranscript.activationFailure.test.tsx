// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest';
import { cleanup, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { renderInSessionChatSurface } from '../sessionChatSurface.testing.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('../useSessionChatSurface.tsx');
const { ChatTranscript } = await import('./ChatTranscript.tsx');

afterEach(cleanup);

it.effect('a failed reopen shows its reason and Retry under the retained transcript', () =>
  Effect.gen(function* () {
    const { registry } = yield* renderInSessionChatSurface(
      <SessionChatSurfaceProvider onClientError={() => undefined}>
        <ChatTranscript />
      </SessionChatSurfaceProvider>,
      {
        session: {
          defects: [{ message: 'The destination folder /work/new does not exist.' }],
          status: 'inactive',
          transcript: {
            cursors: new Map(),
            items: [{ id: 'u1', kind: 'user_message', text: 'kept message' }],
            messageIndices: new Map(),
            toolCallIndices: new Map(),
          },
        },
      },
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        registry.dispose();
      }),
    );
    assert.isNotNull(screen.getByText('kept message'));
    assert.lengthOf(screen.getAllByText(/Activation failed.*\/work\/new does not exist/u), 1);
    assert.isNotNull(screen.getByRole('button', { name: 'Retry' }));
  }).pipe(Effect.scoped),
);
