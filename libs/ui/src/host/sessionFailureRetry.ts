import type { ChatItem, SessionFailureItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import { Option } from 'effect';

type UserMessageItem = Extract<ChatItem, { kind: 'user_message' }>;
type SessionLike = { readonly pendingClientRequest?: unknown; readonly status: string };

/** The fixed text a usage-limit failure's Continue sends as an ordinary user message. */
export const CONTINUE_PROMPT_TEXT = 'Continue where you left off.';

/** A usage-limit failure: Work for region membership, but never hidden in a collapsible segment. */
export const isLimitFailure = (item: ChatItem): item is SessionFailureItem =>
  item.kind === 'session_failure' && item.category === 'limit';

/**
 * Whether a Session failure row may offer an action at all: the Session has no turn or Client→Agent request in
 * flight, and the row is the latest Session failure and sits after the last user message (so an old row replayed by
 * `session/load`, or one a newer turn has superseded, offers none). Yields the last user message (absent when there is none), or `undefined` when no action is offered.
 */
const offeredActionContext = (
  session: SessionLike,
  items: readonly ChatItem[],
  failureId: string,
): { readonly lastUser: UserMessageItem | undefined } | undefined => {
  if (session.status !== 'active' || session.pendingClientRequest !== undefined) {
    return undefined;
  }
  const lastFailure = items.findLast(entry => entry.kind === 'session_failure');
  const lastUserIndex = items.findLastIndex(entry => entry.kind === 'user_message');
  if (lastFailure?.id !== failureId || items.findIndex(entry => entry.id === failureId) < lastUserIndex) {
    return undefined;
  }
  const lastUser = items[lastUserIndex];
  return { lastUser: lastUser?.kind === 'user_message' ? lastUser : undefined };
};

/**
 * The user message a Session failure row's Retry re-sends, if Retry is offered. Images are slim refs in the
 * transcript and would be dropped on a re-send, so a message with images is not retryable.
 */
export const retryableUserMessage = (
  session: SessionLike,
  items: readonly ChatItem[],
  failureId: string,
): Option.Option<UserMessageItem> =>
  Option.fromNullishOr(offeredActionContext(session, items, failureId)?.lastUser).pipe(
    Option.filter(lastUser => (lastUser.images ?? []).length === 0),
  );

/** Whether a usage-limit (`limit`) Session failure row offers Continue; needs no re-sendable last user message. */
export const canContinueFailure = (session: SessionLike, items: readonly ChatItem[], failureId: string): boolean => {
  const row = items.find(entry => entry.id === failureId);
  return (
    row !== undefined &&
    isLimitFailure(row) &&
    row.actions.includes('retry') &&
    offeredActionContext(session, items, failureId) !== undefined
  );
};
