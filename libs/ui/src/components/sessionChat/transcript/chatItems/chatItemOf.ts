import type { ChatItem } from '@lib/orchestration/harness/sessionUpdateReducer';

/** The `ChatItem` variant for a given `kind`. */
export type ChatItemOf<K extends ChatItem['kind']> = Extract<ChatItem, { kind: K }>;
