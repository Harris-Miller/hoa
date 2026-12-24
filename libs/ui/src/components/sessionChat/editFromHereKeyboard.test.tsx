// @vitest-environment happy-dom
import { posix } from 'node:path';

import { assert, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { emptySessionTranscript } from '@lib/orchestration/harness/sessionUpdateReducer';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { $getSelection, $isRangeSelection } from 'lexical';
import type { LexicalEditor } from 'lexical';
import { afterEach, vi } from 'vitest';

import { composerAtom, composerFocusEndAtom } from '../../atoms/composer.atoms.ts';
import { CODEX, installFakeAgent } from '../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';
import { renderInSessionChatSurface } from './sessionChatSurface.testing.tsx';

const toastError = vi.hoisted(() => vi.fn<(message: string) => void>());
vi.mock('sonner', async importOriginal => ({
  ...(await importOriginal<typeof import('sonner')>()),
  toast: { error: toastError },
}));

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('./SessionChatSurfaceProvider.tsx');
const { Composer } = await import('./composer/Composer.tsx');
const { EditFromHereButton } = await import('./transcript/EditFromHereButton.tsx');

afterEach(() => {
  cleanup();
  toastError.mockReset();
});

const transcript = (cursorId: string) => ({
  ...emptySessionTranscript(),
  cursors: new Map([
    [
      cursorId,
      { anchor: { type: 'user_message' as const, messageId: 'user', position: 'before' as const }, rewindable: true },
    ],
  ]),
  items: [{ id: 'user', kind: 'user_message' as const, text: 'recalled' }],
  messageIndices: new Map([['user', 0]]),
});

const setup = Effect.gen(function* () {
  const calls: string[] = [];
  yield* installFakeAgent(calls, { rewind: true });
  const { registry } = yield* renderInSessionChatSurface(
    <SessionChatSurfaceProvider onClientError={() => undefined}>
      <EditFromHereButton itemId="user" />
      <Composer />
    </SessionChatSurfaceProvider>,
    {
      capabilities: { sessionRewind: true },
      session: { cwd: posix.resolve('/proj'), transcript: transcript('cursor') },
    },
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      registry.dispose();
    }),
  );
  return { calls, registry };
});

/**
 * Focus a native button and activate it. happy-dom has no default action for Enter, so the click the browser would
 * synthesize is fired here; a non-button or an untabbable control fails the asserts instead.
 */
const pressEnter = (element: HTMLElement) => {
  act(() => {
    element.focus();
  });
  assert.strictEqual(document.activeElement, element);
  assert.strictEqual(element.tagName, 'BUTTON');
  assert.notStrictEqual(element.tabIndex, -1);
  fireEvent.click(element, { detail: 0 });
};

it.effect('opens and confirms from the keyboard, then puts the caret at the end of the recalled draft', () =>
  Effect.gen(function* () {
    const { calls, registry } = yield* setup;
    pressEnter(screen.getByRole('button', { name: 'Edit from here' }));
    const dialog = screen.getByRole('dialog');
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.isTrue(dialog.contains(document.activeElement));
      }),
    );
    pressEnter(screen.getByRole('button', { name: 'Rewind' }));
    const editor = screen.getByTestId('composer-editor');
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.deepStrictEqual(calls, ['rewind:s1:cursor']);
        assert.strictEqual(document.activeElement, editor);
        assert.isUndefined(registry.get(composerFocusEndAtom));
        const { __lexicalEditor: lexical } = editor as HTMLElement & { __lexicalEditor?: LexicalEditor };
        const caret = lexical?.read(() => {
          const selection = $getSelection();
          return $isRangeSelection(selection)
            ? [selection.anchor.getNode().getTextContent(), selection.anchor.offset]
            : undefined;
        });
        assert.deepStrictEqual(caret, ['recalled', 'recalled'.length]);
      }),
    );
  }).pipe(Effect.scoped),
);

it.effect('refuses a confirmation whose cursor was replaced while the dialog was open', () =>
  Effect.gen(function* () {
    const { calls, registry } = yield* setup;
    fireEvent.click(screen.getByRole('button', { name: 'Edit from here' }));
    act(() => {
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, transcript: transcript('replaced') } },
      }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Rewind' }));
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.deepStrictEqual(toastError.mock.calls, [['This point can no longer be rewound to']]);
      }),
    );
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(registry.get(composerAtom).draft, '');
  }).pipe(Effect.scoped),
);

it.effect('keeps the dialog, and refuses, when the Session stops being rewindable while it is open', () =>
  Effect.gen(function* () {
    const { calls, registry } = yield* setup;
    fireEvent.click(screen.getByRole('button', { name: 'Edit from here' }));
    act(() => {
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, pendingClientRequest: 'prompt' } },
      }));
    });
    assert.isNull(screen.queryByRole('button', { name: 'Edit from here' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rewind' }));
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.deepStrictEqual(toastError.mock.calls, [['Wait for the current turn to finish']]);
      }),
    );
    assert.deepStrictEqual(calls, []);
  }).pipe(Effect.scoped),
);
