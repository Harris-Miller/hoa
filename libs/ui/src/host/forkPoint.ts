import type { AirForkMeta } from '@lib/effect-acp';

import { forkMessageIdForItem } from './sessionUpdateReducer.ts';
import type { SessionTranscript } from './sessionUpdateReducer.ts';

/** What `session/fork` needs to find an agent message: its id, plus content hash and 1-based rank to disambiguate. */
export type ForkPoint = Omit<AirForkMeta['jetbrains']['air']['fork'], 'version'>;

const fingerprint = async (text: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return `sha256:${[...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')}`;
};

/**
 * The fork point of an agent item. The adapter hashes one message id's text, so the fingerprint and occurrence (the
 * 1-based rank among identical-text agent messages up to this one) are sent only when the item holds a single id;
 * a merged item's text is no id's text, and the id alone must do.
 */
export const forkPointForItem = async (
  transcript: SessionTranscript,
  itemId: string,
): Promise<ForkPoint | undefined> => {
  const messageId = forkMessageIdForItem(transcript, itemId);
  const index = transcript.messageIndices.get(itemId);
  const item = index === undefined ? undefined : transcript.items[index];
  if (messageId === undefined || index === undefined || item?.kind !== 'agent_message') return undefined;
  const ids = [...transcript.messageIndices.values()].filter(i => i === index).length;
  if (ids !== 1) return { messageId };
  const messageOccurrence = transcript.items
    .slice(0, index + 1)
    .filter(other => other.kind === 'agent_message' && other.text === item.text).length;
  return { messageFingerprint: await fingerprint(item.text), messageId, messageOccurrence };
};
