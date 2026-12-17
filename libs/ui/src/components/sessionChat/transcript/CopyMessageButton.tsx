import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FC } from 'react';

import { writeTextToClipboard } from '../../../host/writeTextToClipboard.ts';
import { hostRunPromise } from '../../../hostRuntime.ts';
import { IconTooltipButton } from '../../IconTooltipButton.tsx';

const COPIED_MS = 1500;

/** Icon-only "Copy message" control; `getText` is read at click time so streaming text is current. */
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
    <IconTooltipButton
      icon={copied ? Check : Copy}
      label={copied ? 'Copied' : 'Copy message'}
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
    />
  );
};
