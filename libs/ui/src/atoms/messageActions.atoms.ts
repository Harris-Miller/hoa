import { Atom } from 'effect/reactivity';

import { forksAtMessage } from '../host/agentCapabilities.ts';
import { rewindCursorForUserMessage } from '../host/sessionUpdateReducer.ts';
import {
  selectedAtom,
  selectedBackendHarnessCanForkAtom,
  selectedBackendHarnessCanRewindAtom,
  selectedSessionAtom,
  selectedSessionLaunchTargetAtom,
} from './backendState.atoms.ts';

/**
 * Which Fork the message footer shows for an item: `at-message` (provider forks at a message, item has a wire id),
 * `session` (whole-session Fork, only on the last agent message), or `hidden`. Primitive-valued so rows stay memoized.
 */
export type MessageForkMode = 'at-message' | 'hidden' | 'session';

export const messageForkModeAtom = Atom.family((itemId: string) =>
  Atom.make((get): MessageForkMode => {
    const launchTarget = get(selectedSessionLaunchTargetAtom);
    if (launchTarget === undefined || !get(selectedBackendHarnessCanForkAtom)) return 'hidden';
    if (get(selectedAtom)?._tag === 'Virtual') return 'hidden';
    const transcript = get(selectedSessionAtom)?.transcript;
    if (transcript === undefined) return 'hidden';
    const index = transcript.messageIndices.get(itemId);
    const item = index === undefined ? undefined : transcript.items[index];
    if (item?.kind === 'agent_message' && item.fromWire === true && forksAtMessage(launchTarget)) return 'at-message';
    for (let i = transcript.items.length - 1; i >= 0; i -= 1) {
      const last = transcript.items[i];
      if (last?.kind === 'agent_message') return last.id === itemId ? 'session' : 'hidden';
    }
    return 'hidden';
  }),
);

export const rewindCursorForItemAtom = Atom.family((itemId: string) =>
  Atom.make((get): string | undefined => {
    if (!get(selectedBackendHarnessCanRewindAtom)) return undefined;
    const session = get(selectedSessionAtom);
    if (session === undefined || session.pendingClientRequest === 'prompt') return undefined;
    const { transcript } = session;
    const index = transcript.messageIndices.get(itemId) ?? transcript.items.findIndex(item => item.id === itemId);
    if (transcript.items[index]?.kind !== 'user_message') return undefined;
    return rewindCursorForUserMessage(transcript, index);
  }),
);
