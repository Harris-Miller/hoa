// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { $getSelection, $isRangeSelection } from 'lexical';
import type { LexicalEditor } from 'lexical';
import { afterEach } from 'vitest';

import { appendSessionDraft, composerFocusEndAtom } from '../../atoms/composer.atoms.ts';
import { CODEX } from '../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';
import { renderInSessionChatSurface } from './sessionChatSurface.testing.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { SessionChatSurfaceProvider } = await import('./SessionChatSurfaceProvider.tsx');
const { Composer } = await import('./composer/Composer.tsx');

afterEach(cleanup);

it.effect('focuses the end of the draft once the Composer is editable again', () =>
  Effect.gen(function* () {
    const { registry } = yield* renderInSessionChatSurface(
      <SessionChatSurfaceProvider onClientError={() => undefined}>
        <Composer />
      </SessionChatSurfaceProvider>,
      { session: { pendingClientRequest: 'rewind' } },
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        registry.dispose();
      }),
    );
    const editor = screen.getByTestId('composer-editor');
    assert.strictEqual(editor.getAttribute('contenteditable'), 'false');
    act(() => {
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, pendingClientRequest: undefined } },
      }));
      appendSessionDraft(registry, 's1', { attachments: [], draft: 'recalled' });
      registry.set(composerFocusEndAtom, 's1');
    });
    yield* Effect.promise(() =>
      waitFor(() => {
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
