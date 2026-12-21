import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { LexicalExtensionComposer } from '@lexical/react/LexicalExtensionComposer';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import { cn } from 'cn';
import { $getRoot, defineExtension } from 'lexical';
import type { EditorThemeClasses } from 'lexical';
import { useRef, useState } from 'react';
import type { FC, JSX, RefObject } from 'react';

import type { AvailableCommand } from '../../../../host/sessionUpdateReducer.ts';
import { $getLogicalCursorAndAdjacency, $setComposerContent } from './editorDraft.ts';
import { COMPOSER_NODES } from './nodes/composerChipNode.ts';
import { ChipDeletePlugin } from './plugins/ChipDeletePlugin.tsx';
import { ChipifyPlugin } from './plugins/ChipifyPlugin.tsx';
import { CommandMenuKeyPlugin } from './plugins/CommandMenuKeyPlugin.tsx';
import type { ComposerCommandMenuKeyHandlers } from './plugins/CommandMenuKeyPlugin.tsx';
import { EditablePlugin } from './plugins/EditablePlugin.tsx';
import { EscapePlugin } from './plugins/EscapePlugin.tsx';
import { ExternalValuePlugin } from './plugins/ExternalValuePlugin.tsx';
import { FocusEndApiPlugin } from './plugins/FocusEndApiPlugin.tsx';
import { ImagePastePlugin } from './plugins/ImagePastePlugin.tsx';
import { SubmitOnEnterPlugin } from './plugins/SubmitOnEnterPlugin.tsx';

export type ComposerPromptChange = {
  readonly adjacentToToken: boolean;
  readonly cursor: number;
  readonly text: string;
};

export type { ComposerCommandMenuKeyHandlers };

/** Combobox state of the editor while a `/`, `$` or `@` menu is open (the menu's rows never take focus). */
export type ComposerMenuAria = {
  readonly activeDescendant: string | undefined;
  readonly controls: string;
  readonly expanded: boolean;
};

export type ComposerPromptEditorProps = {
  readonly availableCommands?: readonly AvailableCommand[];
  readonly commandMenu?: ComposerCommandMenuKeyHandlers;
  readonly disabled: boolean;
  readonly menuAria?: ComposerMenuAria;
  /** Parent assigns `() => void` that focuses the editor with the caret at root end. */
  readonly focusEndRef?: RefObject<(() => void) | null>;
  readonly onChange: (next: ComposerPromptChange) => void;
  /** Esc when no typeahead menu consumed it. Return nothing; the editor swallows the key only if set. */
  readonly onEscape?: () => void;
  /** Image-only paste; when set, clipboard images go here (text pastes are untouched). */
  readonly onPasteImages?: (files: readonly File[]) => void;
  readonly onSubmit: () => void;
  readonly placeholder: string;
  /** When set, applied after an external `value` sync, then cleared by the editor. */
  readonly syncCursorRef?: RefObject<null | number>;
  readonly value: string;
};

const lexicalTheme: EditorThemeClasses = {
  paragraph: 'm-0',
};

const onError = (error: Error): void => {
  console.error(error);
};

const ComposerErrorBoundary: FC<{
  readonly children: JSX.Element;
  readonly onError: (error: Error) => void;
}> = ({ children, onError: reportError }) => (
  <LexicalErrorBoundary onError={reportError}>{children}</LexicalErrorBoundary>
);

export const ComposerPromptEditor: FC<ComposerPromptEditorProps> = ({
  availableCommands = [],
  commandMenu,
  disabled,
  focusEndRef,
  menuAria,
  onChange,
  onEscape,
  onPasteImages,
  onSubmit,
  placeholder,
  syncCursorRef,
  value,
}) => {
  const lastEmittedRef = useRef(value);

  // Stable once: LexicalExtensionComposer recreates the editor if `extension` identity changes.
  // oxlint-disable-next-line react/hook-use-state -- setter unused; extension identity must stay fixed
  const [extension] = useState(() =>
    defineExtension({
      $initialEditorState: () => {
        $setComposerContent(value, availableCommands);
      },
      // EditablePlugin owns editable; starts true, flips on mount if needed.
      editable: true,
      name: 'ComposerPromptEditor',
      namespace: 'ComposerPromptEditor',
      nodes: COMPOSER_NODES,
      onError,
      theme: lexicalTheme,
    }),
  );

  return (
    <LexicalExtensionComposer contentEditable={null} extension={extension}>
      <div className={cn('relative bg-transparent', disabled && 'opacity-50')}>
        <PlainTextPlugin
          contentEditable={
            <ContentEditable
              aria-activedescendant={menuAria?.activeDescendant}
              aria-autocomplete={menuAria === undefined ? undefined : 'list'}
              aria-controls={menuAria?.expanded === true ? menuAria.controls : undefined}
              aria-expanded={menuAria?.expanded}
              aria-haspopup={menuAria === undefined ? undefined : 'listbox'}
              aria-multiline={menuAria === undefined ? true : undefined}
              aria-placeholder={placeholder}
              className="max-h-50 min-h-10 overflow-y-auto px-3 py-2 text-[length:var(--hoa-composer-font-size-narrow)] leading-[1.43] wrap-break-word whitespace-pre-wrap outline-none md:text-[length:var(--hoa-composer-font-size)] md:leading-[1.625] [&_.composer-command-chip-host]:inline [&_.composer-command-chip-host]:align-baseline [&_.composer-markdown-link-chip-host]:inline [&_.composer-markdown-link-chip-host]:align-baseline"
              data-testid="composer-editor"
              placeholder={
                <div className="pointer-events-none absolute top-2 right-3 left-3 truncate text-[length:var(--hoa-composer-font-size-narrow)] leading-[1.43] whitespace-nowrap text-muted-foreground select-none md:text-[length:var(--hoa-composer-font-size)] md:leading-[1.625]">
                  {placeholder}
                </div>
              }
              role={menuAria === undefined ? undefined : 'combobox'}
            />
          }
          ErrorBoundary={ComposerErrorBoundary}
        />
      </div>
      <HistoryPlugin />
      {/* The chipify rebuild is history-merge tagged; it must still report (adjacentToToken closes the menu). */}
      <OnChangePlugin
        ignoreHistoryMergeTagChange={false}
        onChange={editorState => {
          editorState.read(() => {
            const text = $getRoot().getTextContent();
            const { adjacentToToken, cursor } = $getLogicalCursorAndAdjacency();
            lastEmittedRef.current = text;
            onChange({ adjacentToToken, cursor, text });
          });
        }}
      />
      <ExternalValuePlugin
        availableCommands={availableCommands}
        lastEmittedRef={lastEmittedRef}
        syncCursorRef={syncCursorRef}
        value={value}
      />
      <EditablePlugin disabled={disabled} />
      {focusEndRef === undefined ? null : <FocusEndApiPlugin focusEndRef={focusEndRef} />}
      <ChipifyPlugin availableCommands={availableCommands} />
      <ChipDeletePlugin />
      {onEscape === undefined ? null : <EscapePlugin onEscape={onEscape} />}
      {onPasteImages === undefined ? null : <ImagePastePlugin onPasteImages={onPasteImages} />}
      <SubmitOnEnterPlugin menuOpen={commandMenu?.open === true} onSubmit={onSubmit} />
      <CommandMenuKeyPlugin commandMenu={commandMenu} />
    </LexicalExtensionComposer>
  );
};
