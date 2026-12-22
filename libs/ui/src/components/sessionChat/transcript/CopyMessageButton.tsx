import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FC } from 'react';

import { writeTextToClipboard } from '../../../host/writeTextToClipboard.ts';
import { hostRunPromise } from '../../../hostRuntime.ts';
import { FocusableTooltipButton } from '../../FocusableTooltipButton.tsx';

const COPIED_MS = 1500;

/** Hover/focus reveal for the message action icons; their message must carry the `group/copy` class. */
export const MESSAGE_ACTION_REVEAL_CLASS =
  'opacity-0 transition-opacity focus-visible:opacity-100 group-focus-within/copy:opacity-100 group-hover/copy:opacity-100 pointer-coarse:opacity-100';

/**
 * Small icon-only "Copy message" control, shown only while the message is hovered or focused (or on touch). Its message
 * must carry the `group/copy` class. `getText` is read at click time so streaming text is current.
 */
export const CopyMessageButton: FC<{ readonly getText: () => string }> = ({ getText }) => {
  const [copied, setCopied] = useState(false);
  const revertTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      clearTimeout(revertTimeout.current);
    },
    [],
  );

  return (
    <FocusableTooltipButton
      aria-label={copied ? 'Copied' : 'Copy message'}
      className={MESSAGE_ACTION_REVEAL_CLASS}
      onClick={() => {
        clearTimeout(revertTimeout.current);
        hostRunPromise(writeTextToClipboard(getText()))
          .then(() => {
            setCopied(true);
            clearTimeout(revertTimeout.current);
            revertTimeout.current = setTimeout(() => {
              setCopied(false);
            }, COPIED_MS);
          })
          .catch(() => undefined);
      }}
      size="icon-xs"
      tooltip={copied ? 'Copied' : 'Copy message'}
      variant="ghost"
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
    </FocusableTooltipButton>
  );
};
