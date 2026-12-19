import { useAtomValue } from '@effect/atom-react';

import { chatWidthAtom } from '../../atoms/boundHarnessAtoms.ts';
import type { ChatWidth } from '../../atoms/userSettings/userSettings.atoms.ts';

const CLASS_BY_WIDTH: Record<ChatWidth, string> = {
  comfortable: 'mx-auto w-full max-w-[900px]',
  full: 'mx-auto w-full max-w-none',
  wide: 'mx-auto w-full max-w-[1200px]',
};

/** Caps a Chat column at the Chat width (900px comfortable, 1200px wide) and centres it in the pane. */
export const chatWidthClass = (width: ChatWidth): string => CLASS_BY_WIDTH[width];

/** `chatWidthClass` for the current Chat width setting. */
export const useChatWidthClass = () => chatWidthClass(useAtomValue(chatWidthAtom));
