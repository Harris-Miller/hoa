import { forksAtMessage } from '@lib/orchestration/harness/agentCapabilities';
import { hasPendingInteraction } from '@lib/orchestration/harness/pendingInteractions';
import { rewindCursorForItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import { Atom } from 'effect/reactivity';

import {
  selectedAtom,
  selectedBackendHarnessBackgroundActiveAtom,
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

/** Id of the last agent message, scanned once per transcript change rather than once per row. */
export const lastAgentMessageIdAtom = Atom.make((get): string | undefined => {
  const items = get(selectedSessionAtom)?.transcript.items;
  if (items === undefined) return undefined;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item?.kind === 'agent_message') return item.id;
  }
  return undefined;
});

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
    return get(lastAgentMessageIdAtom) === itemId ? 'session' : 'hidden';
  }),
);

export const rewindCursorForItemAtom = Atom.family((itemId: string) =>
  Atom.make((get): string | undefined => {
    if (!get(selectedBackendHarnessCanRewindAtom)) return undefined;
    const session = get(selectedSessionAtom);
    if (session?.status !== 'active' || session.pendingClientRequest !== undefined) return undefined;
    if (session.pendingCloses !== undefined || hasPendingInteraction(session)) return undefined;
    if (get(selectedBackendHarnessBackgroundActiveAtom)) return undefined;
    return rewindCursorForItem(session.transcript, itemId)?.cursorId;
  }),
);
