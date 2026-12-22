import { Atom } from 'effect/reactivity';

import { forksAtMessage } from '../host/agentCapabilities.ts';
import { rewindCursorForUserMessage } from '../host/sessionUpdateReducer.ts';
import {
  selectedBackendHarnessCanForkAtom,
  selectedBackendHarnessCanRewindAtom,
  selectedSessionAtom,
  selectedSessionLaunchTargetAtom,
} from './backendState.atoms.ts';

export const forkFromHereAvailableAtom = Atom.family((itemId: string) =>
  Atom.make(get => {
    const launchTarget = get(selectedSessionLaunchTargetAtom);
    if (launchTarget === undefined || !forksAtMessage(launchTarget) || !get(selectedBackendHarnessCanForkAtom)) {
      return false;
    }
    const transcript = get(selectedSessionAtom)?.transcript;
    const index = transcript?.messageIndices.get(itemId);
    const item = index === undefined ? undefined : transcript?.items[index];
    return item?.kind === 'agent_message' && item.fromWire === true;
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
