import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $getRoot } from 'lexical';
import { useEffect } from 'react';
import type { FC, RefObject } from 'react';

export const FocusEndApiPlugin: FC<{ readonly focusEndRef: RefObject<(() => void) | null> }> = ({ focusEndRef }) => {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    focusEndRef.current = () => {
      editor.update(() => {
        $getRoot().selectEnd();
      });
      // `editor.focus` alone only moves the Lexical selection until the DOM reconciles.
      editor.getRootElement()?.focus({ preventScroll: true });
      editor.focus();
    };
    return () => {
      focusEndRef.current = null;
    };
  }, [editor, focusEndRef]);

  return null;
};
