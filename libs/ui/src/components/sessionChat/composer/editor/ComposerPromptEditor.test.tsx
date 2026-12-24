// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import type { AvailableCommand } from '@lib/orchestration/harness/sessionUpdateReducer';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  HISTORY_PUSH_TAG,
  KEY_ENTER_COMMAND,
  PASTE_COMMAND,
  UNDO_COMMAND,
} from 'lexical';
import type { LexicalEditor } from 'lexical';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';
import type { ComposerPromptChange } from './ComposerPromptEditor.tsx';
import type { ComposerCommandMenuKeyHandlers } from './plugins/CommandMenuKeyPlugin.tsx';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { ComposerPromptEditor } = await import('./ComposerPromptEditor.tsx');

afterEach(cleanup);

const statusCommand: readonly AvailableCommand[] = [{ description: 'Show status', isSkill: false, name: 'status' }];

const mount = (
  value: string,
  options: {
    readonly availableCommands?: readonly AvailableCommand[];
    readonly commandMenu?: ComposerCommandMenuKeyHandlers;
    readonly onSubmit?: () => void;
    readonly onChange?: (next: ComposerPromptChange) => void;
    readonly onPasteImages?: (files: readonly File[]) => void;
    readonly onDropCapture?: (event: React.DragEvent) => void;
  } = {},
) => {
  const props = {
    availableCommands: options.availableCommands,
    commandMenu: options.commandMenu,
    disabled: false,
    onChange: options.onChange ?? (() => undefined),
    onPasteImages: options.onPasteImages,
    onSubmit: options.onSubmit ?? (() => undefined),
    placeholder: 'Message',
  };
  const tree = (next: string) => (
    <div onDrop={options.onDropCapture}>
      <ComposerPromptEditor {...props} value={next} />
    </div>
  );
  const view = render(tree(value));
  return {
    rerender: (next: string) => {
      view.rerender(tree(next));
    },
  };
};

/** Retries `check` until it stops throwing (Lexical commits and listeners run asynchronously). */
const eventually = (check: () => void) => Effect.promise(() => waitFor(check));

const editable = (): HTMLElement => screen.getByTestId('composer-editor');

const lexicalEditor = (): LexicalEditor => {
  const { __lexicalEditor: editor } = editable() as HTMLElement & { __lexicalEditor?: LexicalEditor };
  if (editor === undefined) {
    throw new Error('Lexical editor not attached to the content-editable');
  }
  return editor;
};

/** Replaces the draft with one plain text node, as a user edit would, and puts the caret at its end. */
const typeInto = (value: string, tag?: typeof HISTORY_PUSH_TAG): void => {
  lexicalEditor().update(
    () => {
      const text = $createTextNode(value);
      $getRoot().clear().append($createParagraphNode().append(text));
      text.select(value.length, value.length);
    },
    tag === undefined ? undefined : { tag },
  );
};

const assertNoStyling = (): void => {
  assert.isNull(editable().querySelector('strong, em, code, s'));
};

describe('ComposerPromptEditor literal Markdown', () => {
  it.effect('shows Markdown in the draft as unstyled literal text', () =>
    Effect.gen(function* () {
      const text = '**bold** and `code`\n# Title\n> quote\n- item\n```\n**raw**\n```';
      mount(text);
      yield* eventually(() => {
        assert.strictEqual(
          lexicalEditor()
            .getEditorState()
            .read(() => $getRoot().getTextContent()),
          text,
        );
      });
      assertNoStyling();
    }),
  );

  it.effect('keeps Markdown literal when the draft text is replaced from outside', () =>
    Effect.gen(function* () {
      const view = mount('plain');
      view.rerender('now **bold**');
      yield* eventually(() => {
        assert.strictEqual(editable().textContent, 'now **bold**');
      });
      assertNoStyling();
    }),
  );

  it.effect('reports typed Markdown unchanged and unstyled', () =>
    Effect.gen(function* () {
      let last: ComposerPromptChange | undefined;
      mount('', {
        onChange: next => {
          last = next;
        },
      });
      typeInto('typed **bold**');
      yield* eventually(() => {
        assert.strictEqual(last?.text, 'typed **bold**');
      });
      assert.strictEqual(editable().textContent, 'typed **bold**');
      assertNoStyling();
    }),
  );

  it.effect('keeps the caret at the same draft offset', () =>
    Effect.gen(function* () {
      let last: ComposerPromptChange | undefined;
      mount('', {
        onChange: next => {
          last = next;
        },
      });
      lexicalEditor().update(() => {
        const text = $createTextNode('a **b** c');
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(5, 5);
      });
      yield* eventually(() => {
        assert.deepStrictEqual({ cursor: last?.cursor, text: last?.text }, { cursor: 5, text: 'a **b** c' });
      });
    }),
  );

  it.effect('keeps Command Chips alongside literal Markdown', () =>
    Effect.gen(function* () {
      mount('/status **now**', { availableCommands: statusCommand });
      yield* eventually(() => {
        assert.isNotNull(editable().querySelector('[data-testid="composer-command-chip"]'));
      });
      assert.strictEqual(editable().textContent.endsWith('**now**'), true);
      assertNoStyling();
    }),
  );

  it.effect('keeps Markdown Link Chips alongside literal Markdown', () =>
    Effect.gen(function* () {
      mount('**a** [f](/src/f.ts) _b_');
      yield* eventually(() => {
        assert.isNotNull(editable().querySelector('.composer-markdown-link-chip-host'));
      });
      assert.strictEqual(editable().textContent.startsWith('**a** '), true);
      assertNoStyling();
    }),
  );

  it.effect('reports the caret as adjacent to a chip once an edit has been chipified', () =>
    Effect.gen(function* () {
      let last: ComposerPromptChange | undefined;
      mount('', {
        availableCommands: statusCommand,
        onChange: next => {
          last = next;
        },
      });
      typeInto('/status');
      yield* eventually(() => {
        assert.isNotNull(editable().querySelector('[data-testid="composer-command-chip"]'));
      });
      // The Composer Menu closes on this: a caret next to a chip is not a Composer Trigger.
      yield* eventually(() => {
        assert.isTrue(last?.adjacentToToken);
      });
    }),
  );
});

const pasteWith = (items: { readonly files: File[]; readonly text: string }) => {
  const clipboardData = {
    files: items.files,
    getData: (type: string) => (type === 'text/plain' ? items.text : ''),
    items: [],
    types: items.files.length > 0 ? ['Files', ...(items.text === '' ? [] : ['text/plain'])] : ['text/plain'],
  };
  const pasteEvent = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(pasteEvent, 'clipboardData', { value: clipboardData });
  lexicalEditor().dispatchCommand(PASTE_COMMAND, pasteEvent);
  return pasteEvent;
};

const imageFile = () => new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });

describe('ComposerPromptEditor image paste and drop', () => {
  it.effect('forwards an image-only paste and inserts no text', () =>
    Effect.gen(function* () {
      const received: File[][] = [];
      mount('', {
        onPasteImages: files => {
          received.push([...files]);
        },
      });
      editable().focus();
      const file = imageFile();
      const event = pasteWith({ files: [file], text: '' });
      yield* eventually(() => {
        assert.strictEqual(received.length, 1);
      });
      assert.deepStrictEqual(received[0], [file]);
      assert.isTrue(event.defaultPrevented);
      assert.strictEqual(editable().textContent, '');
    }),
  );

  it.effect('leaves a text + image paste to Lexical', () =>
    Effect.gen(function* () {
      let calls = 0;
      mount('', {
        onPasteImages: () => {
          calls += 1;
        },
      });
      editable().focus();
      lexicalEditor().update(() => {
        $getRoot().selectEnd();
      });
      pasteWith({ files: [imageFile()], text: 'hello' });
      yield* eventually(() => {
        assert.strictEqual(editable().textContent, 'hello');
      });
      assert.strictEqual(calls, 0);
    }),
  );

  it.effect('lets a native file drop bubble to the parent without inserting text', () =>
    Effect.gen(function* () {
      const dropped: File[][] = [];
      mount('', {
        onDropCapture: event => {
          dropped.push([...event.dataTransfer.files]);
        },
      });
      const file = imageFile();
      const drop = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(drop, 'dataTransfer', {
        value: { files: [file], getData: () => '', items: [], types: ['Files'] },
      });
      editable().dispatchEvent(drop);
      yield* Effect.promise(
        () =>
          new Promise<void>(resolve => {
            setTimeout(resolve, 20);
          }),
      );
      assert.deepStrictEqual(dropped, [[file]]);
      assert.strictEqual(editable().textContent, '');
    }),
  );
});

describe('ComposerPromptEditor paste and undo', () => {
  it.effect('keeps Markdown pasted as plain text literal', () =>
    Effect.gen(function* () {
      let last: ComposerPromptChange | undefined;
      mount('', {
        onChange: next => {
          last = next;
        },
      });
      editable().focus();
      lexicalEditor().update(() => {
        $getRoot().selectEnd();
      });
      const clipboardData = {
        files: [],
        getData: (type: string) => (type === 'text/plain' ? '**p**\n> q' : ''),
        types: ['text/plain'],
      };
      // Lexical only reads a real ClipboardEvent, and happy-dom does not populate its clipboardData.
      const pasteEvent = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, 'clipboardData', { value: clipboardData });
      lexicalEditor().dispatchCommand(PASTE_COMMAND, pasteEvent);
      yield* eventually(() => {
        assert.strictEqual(last?.text, '**p**\n> q');
      });
      assertNoStyling();
    }),
  );

  it.effect('undoes an edit', () =>
    Effect.gen(function* () {
      let last: ComposerPromptChange | undefined;
      mount('', {
        onChange: next => {
          last = next;
        },
      });
      // The first edit only seeds the history stack; the second, pushed as its own entry, is the one undone.
      typeInto('a');
      yield* eventually(() => {
        assert.strictEqual(last?.text, 'a');
      });
      typeInto('a **b**', HISTORY_PUSH_TAG);
      yield* eventually(() => {
        assert.strictEqual(last?.text, 'a **b**');
      });
      lexicalEditor().dispatchCommand(UNDO_COMMAND, undefined);
      yield* eventually(() => {
        assert.strictEqual(last?.text, 'a');
      });
      assert.strictEqual(editable().textContent, 'a');
    }),
  );
});

const pressEnter = (shiftKey: boolean): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', shiftKey });
  lexicalEditor().dispatchCommand(KEY_ENTER_COMMAND, event);
  return event;
};

describe('ComposerPromptEditor Enter', () => {
  it.effect('submits on Enter', () =>
    Effect.gen(function* () {
      let submitted = 0;
      mount('hello', {
        onSubmit: () => {
          submitted += 1;
        },
      });
      yield* eventually(() => {
        assert.strictEqual(editable().textContent, 'hello');
      });
      const event = pressEnter(false);
      assert.strictEqual(submitted, 1);
      assert.isTrue(event.defaultPrevented);
    }),
  );

  it.effect('leaves Shift+Enter for a newline instead of submitting', () =>
    Effect.gen(function* () {
      let submitted = 0;
      mount('hello', {
        onSubmit: () => {
          submitted += 1;
        },
      });
      yield* eventually(() => {
        assert.strictEqual(editable().textContent, 'hello');
      });
      const event = pressEnter(true);
      assert.strictEqual(submitted, 0);
      assert.isFalse(event.defaultPrevented);
    }),
  );

  it.effect('selects the menu item instead of submitting while the command menu is open', () =>
    Effect.gen(function* () {
      let submitted = 0;
      let selected = 0;
      mount('/st', {
        availableCommands: statusCommand,
        commandMenu: {
          onArrowDown: () => undefined,
          onArrowUp: () => undefined,
          onDismiss: () => undefined,
          onSelect: () => {
            selected += 1;
          },
          onSpaceDismiss: () => undefined,
          open: true,
        },
        onSubmit: () => {
          submitted += 1;
        },
      });
      yield* eventually(() => {
        assert.strictEqual(editable().textContent, '/st');
      });
      pressEnter(false);
      assert.strictEqual(submitted, 0);
      assert.strictEqual(selected, 1);
    }),
  );
});
